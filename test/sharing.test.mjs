import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createApp} from '../server/index.js';

async function fixture(t) {
  const dir = mkdtempSync(path.join(os.tmpdir(),'folio-sharing-')), seedDir = path.join(dir,'seed');
  mkdirSync(path.join(seedDir,'data'),{recursive:true});
  const seed = (c,docs) => writeFileSync(path.join(seedDir,'data',c+'.json'),JSON.stringify(docs));
  seed('pages',[{id:'seed-child',parent:'root',content:'sealed seed text'}, {id:'open',content:'<page url="/root">sealed link</page>'}]);
  seed('dbs',[{id:'table',parent:'seed-child',sources:[{rows:[{id:'entry',title:'sealed row'}]}]}]);
  const app = createApp({dataDir:dir,seedDir,env:{FOLIO_AI:'off'}});
  await new Promise(r => app.server.listen(0,'127.0.0.1',r));
  const base = 'http://127.0.0.1:' + app.server.address().port;
  t.after(async () => {app.server.closeAllConnections(); await app.shutdown(); rmSync(dir,{recursive:true,force:true})});
  async function account(name,role,ws) {
    const u = await app.auth.signup({name,email:name+'@example.test',password:'local-test-password',invite:role && app.auth.newInvite(role,ws)});
    const headers = {Cookie:'folio_session='+app.auth.newSession(u.id),'X-Folio':'1','Content-Type':'application/json'};
    const raw = (url,opts) => fetch(base+url,{headers,...opts});
    const call = async (url,method='GET',b) => {const r=await raw(url,{method,body:b && JSON.stringify(b)}); return {status:r.status,body:await r.json()}};
    const put = (col,id,data,extra) => call('/api/docs','PUT',{col,id,data,...extra});
    const share = (members,id='root',col='pages') => call('/api/sharing?' + new URLSearchParams({id,col}), 'PUT',{members});
    // A GET has no request body.
    const info = (id='root',col='pages') => call('/api/sharing?' + new URLSearchParams({id,col}));
    return {id:u.id,raw,call,put,share,info,docs: async col => (await call('/api/docs?col='+encodeURIComponent(col))).body.docs};
  }
  const owner=await account('owner'), writer=await account('writer','member'), editor=await account('editor','member'), viewer=await account('viewer','viewer');
  await writer.put('pages','root',{title:'sealed root',content:'sealed first version',by:owner.id,author:owner.id});
  return {app,owner,writer,editor,viewer,account};
}

test('only the authenticated creator changes the audience, using current members of this workspace',async t => {
  const {app,owner,writer,editor,viewer,account}=await fixture(t);
  await editor.put('pages','root',{title:'new title',by:editor.id,author:editor.id});
  assert.equal((await writer.info()).body.author,writer.id);
  assert.equal((await editor.call('/api/docs?col=pages&id=root','DELETE')).status,403);
  for (const u of [owner,editor,viewer]) assert.equal((await u.share([u.id])).status,403);
  const ws = app.spaces.create(app.auth.byId(owner.id),'Other workspace'); const other = await account('outside','member',ws.id);
  for (const invalid of [[other.id],['missing'],{},'everyone']) assert.equal((await writer.share(invalid)).status,400);
  assert.equal((await writer.share([viewer.id,viewer.id,writer.id])).status,200);
  assert.deepEqual((await writer.info()).body.members,[viewer.id]);
  assert.equal((await owner.info()).status,404); assert.equal((await editor.info()).status,404);
  const cross = await other.call('/api/sharing?ws=main&id=root'); assert.equal(cross.status,403);
  assert.equal((await viewer.share(null)).status,403);
  assert.equal((await writer.share([])).status,200); assert.equal((await viewer.info()).status,404);
  assert.equal((await writer.share(null)).status,200); assert.equal((await viewer.info()).status,200);
  // Old shared documents did not retain an authenticated creator. The last editor cannot claim one.
  app.store.db.prepare("UPDATE docs SET creator=NULL WHERE id='root'").run();
  assert.equal((await editor.share([])).status,403);
  assert.equal((await writer.put('pages','root',{title:'another edit',author:writer.id})).status,200);
  assert.equal((await writer.share([])).status,403);
});

test('nested restrictions intersect across stored and seed pages, row bodies, comments and search inputs',async t => {
  const {owner,writer,editor,viewer}=await fixture(t);
  await writer.put('pages','entry',{content:'sealed row body'}); // inherits through the row, even with no page parent
  await editor.put('pages','inner',{parent:'entry',title:'sealed inner'});
  await writer.put('comments','thread',{page:'inner',text:'sealed thread'});
  await editor.put('comments','reply',{page:'inner',root:'thread',text:'sealed reply'});
  await writer.share([editor.id,viewer.id]); await editor.share([viewer.id,owner.id],'inner');
  const text = async (u,url) => JSON.stringify((await u.call(url)).body);
  for (const url of ['/data/pages.json','/data/dbs.json','/api/docs?col=pages','/api/docs?col=comments']) {
    assert.doesNotMatch(await text(owner,url),/sealed/); assert.match(await text(viewer,url),/sealed/);
  }
  assert.equal((await writer.info('inner')).status,404,'no root-author bypass of a narrower child grant');
  assert.equal((await viewer.info('entry','rows')).body.inherited,true);
  assert.equal((await viewer.put('pages','entry',{content:'edit'})).status,403);
  assert.equal((await viewer.put('comments','own',{page:'entry',text:'viewer note'})).status,200);
  assert.equal((await editor.put('pages','entry',{content:'editor note'})).status,200);
  assert.equal((await writer.share([editor.id])).status,200);
  assert.doesNotMatch(await text(viewer,'/api/docs?col=comments'),/viewer note|sealed/);
  assert.equal((await viewer.put('comments','other',{page:'entry',text:'no'})).status,403);
  assert.equal((await viewer.call('/api/docs?col=comments&id=own','DELETE')).status,403);
  assert.equal((await editor.share(null,'inner')).status,200);
  assert.equal((await owner.info('inner')).status,404,'removing a child rule never bypasses its parent');
});

test('raw writes, stale merges and moves cannot reveal, overwrite or detach protected descendants',async t => {
  const {app,owner,writer,editor}=await fixture(t);
  await writer.put('pages','child',{parent:'root',content:'sealed content',updatedAt:40});
  await writer.put('dbs','packed',{parent:'root',seedRows:JSON.stringify([{id:'packed-entry',title:'sealed packed'}])});
  await writer.put('pages','packed-entry',{content:'sealed embedded body'});
  await writer.share([editor.id]);
  for (const extra of [{expect:1},{base:'old',fields:['content']},{}]) {
    const r=await owner.put('pages','child',{parent:null,title:'guess'},extra);
    assert.equal(r.status,403); assert.doesNotMatch(JSON.stringify(r.body),/sealed/);
  }
  for (const [col,id,data] of [['rows','newrow',{db:'table'}],['pages','newpage',{parent:'entry'}],['dbs','newdb',{parent:'child'}],['comments','newcm',{page:'packed-entry'}]]) assert.equal((await owner.put(col,id,data)).status,403);
  assert.equal((await editor.put('pages','child',{parent:null,content:'sealed content'})).status,403);
  assert.equal((await editor.put('pages','child',{moved:true})).status,403);
  assert.equal((await editor.call('/api/docs?col=pages&id=child','DELETE')).status,403);
  assert.equal((await editor.put('dbs','packed',{parent:'root',seedRows:'[]'})).status,403);
  assert.equal((await editor.put('pages','child',{parent:'root',content:'new draft',members:[owner.id]})).status,200);
  assert.ok(!(await owner.docs('pages')).some(x=>x.id==='child'));
  const r=await editor.put('pages','root',{parent:'child',content:'cycle'}); assert.equal(r.status,403);
  // Redacting a child link does not destroy the parent's canonical text on an unrelated save.
  const visible=(await owner.call('/data/pages.json')).body.find(x=>x.id==='open'); assert.equal(visible.content,'');
  await owner.put('pages','open',{title:'Renamed',content:visible.content},{fields:['title']});
  assert.match((await writer.docs('pages')).find(x=>x.id==='open').data.content,/sealed link/);
  assert.match((await writer.call('/data/pages.json')).body.find(x=>x.id==='open').content,/sealed link/);
  assert.equal(app.store.get('pages','child').content,'new draft');
});

test('private sharing promotes precisely one tree, atomically, without changing other private pages',async t => {
  const {app,owner,writer,editor}=await fixture(t); const p='data/users/'+writer.id+'/lists/';
  const tree=[['pages','private-root',{}],['pages','private-child',{parent:'private-root'}],['dbs','private-table',{parent:'private-child'}],['rows','private-row',{db:'private-table'}],['pages','private-row',{content:'row text'}],['comments','private-comment',{page:'private-row',text:'comment'}]];
  for(const [k,id,d] of tree) await writer.put(p+k,id,d);
  await writer.put(p+'pages','other-private',{content:'still private'});
  assert.equal((await editor.share([editor.id],'private-root',p+'pages')).status,404);
  assert.equal((await writer.share([editor.id],'private-child',p+'pages')).status,403);
  assert.equal((await writer.share(null,'private-root',p+'pages')).status,400);
  // A name collision late in the tree aborts the entire promotion.
  await owner.put('comments','private-comment',{text:'collision'});
  assert.equal((await writer.share([editor.id],'private-root',p+'pages')).status,409);
  assert.ok(app.store.get(p+'pages','private-root')); assert.equal(app.store.get('pages','private-root'),null);
  await owner.call('/api/docs?col=comments&id=private-comment','DELETE');
  assert.equal((await writer.share([editor.id],'private-root',p+'pages')).status,200);
  for(const [k,id] of tree) {
    assert.ok((await editor.docs(k)).some(x=>x.id===id)); assert.ok(!(await owner.docs(k)).some(x=>x.id===id));
    assert.equal(app.store.get(p+k,id),null);
  }
  assert.ok(app.store.get(p+'pages','other-private')); assert.ok(!(await editor.docs('pages')).some(x=>x.id==='other-private'));
  await writer.share([],'private-root'); assert.ok(!(await editor.docs('rows')).some(x=>x.id==='private-row'));
});

test('leaving or removal drops named grants; rejoining the workspace does not restore them',async t => {
  const {app,owner,editor}=await fixture(t);
  const {id:ws}=app.spaces.create(app.auth.byId(owner.id),'Side space');
  const join=()=>app.auth.join(editor.id,app.auth.newInvite('member',ws));
  join();
  const path='/api/sharing?ws='+ws+'&id=side';
  await owner.call('/api/docs?ws='+ws,'PUT',{col:'pages',id:'side',data:{title:'Side page'}});
  for (const how of ['leave','remove']) {
    assert.equal((await owner.call(path,'PUT',{members:[editor.id]})).status,200);
    assert.equal((await editor.call(path)).status,200);
    if (how==='leave') await editor.call('/api/workspaces/leave','POST',{id:ws});
    else await owner.call('/api/admin/remove?ws='+ws,'POST',{id:editor.id});
    assert.equal((await editor.call(path)).status,403);
    join(); assert.equal((await editor.call(path)).status,404);
  }
});

test('open event streams lose access immediately; grants and missed invalidations carry no content',async t => {
  const {owner,writer,editor}=await fixture(t);
  async function stream(u,query='') {
    const ac=new AbortController(); t.after(()=>ac.abort()); const r=await u.raw('/api/events'+query,{signal:ac.signal});
    const reader=r.body.getReader(), decoder=new TextDecoder(); let buf='';
    return async marker => {while(!buf.includes(marker)) {const {value,done}=await reader.read(); assert.equal(done,false); buf+=decoder.decode(value,{stream:true})} const text=buf; buf=''; return text};
  }
  const blocked=await stream(owner), chosen=await stream(editor);
  await writer.share([editor.id]); await writer.put('comments','first',{page:'entry',text:'sealed first'});
  await writer.put('pages','barrier',{title:'barrier-one'});
  assert.doesNotMatch(await blocked('barrier-one'),/sealed|entry|"id":"root"/);
  assert.match(await chosen('barrier-one'),/sealed first/);
  await writer.share([]); await writer.put('comments','second',{page:'entry',text:'sealed second'});
  await writer.put('pages','barrier',{title:'barrier-two'});
  const after=await chosen('barrier-two'); assert.match(after,/"col":"sharing"/); assert.doesNotMatch(after,/sealed second|entry/);
  const stale=await stream(editor,'?sharing=0'); assert.match(await stale('"col":"sharing"'),/sharing/);
});
