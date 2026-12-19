/* Ready-made libraries: fonts, covers, icons and page templates.
   Everything here is original or built from what the device already has: no font files, no image files, nothing to download.
   To add an entry, add a line to one of the lists below. */
(() => {
  /* ---------- fonts: stacks of fonts that ship with Mac, Windows, iOS, Android and Linux ---------- */
  const FONTS = [
    ['default', 'Default', ''],
    ['serif', 'Serif', 'Lyon-Text, Charter, "Bitstream Charter", "Sitka Text", Cambria, Georgia, serif'],
    ['mono', 'Mono', 'ui-monospace, "SFMono-Regular", "Cascadia Code", Menlo, Consolas, "DejaVu Sans Mono", monospace'],
    ['rounded', 'Rounded', 'ui-rounded, "SF Pro Rounded", "Hiragino Maru Gothic ProN", Quicksand, Comfortaa, Manjari, "Arial Rounded MT Bold", Calibri, sans-serif'],
    ['humanist', 'Humanist', 'Seravek, "Gill Sans Nova", Ubuntu, Calibri, "DejaVu Sans", source-sans-pro, sans-serif'],
    ['geometric', 'Geometric', 'Avenir, Montserrat, Corbel, "URW Gothic", source-sans-pro, sans-serif'],
    ['classic', 'Classic', '"Iowan Old Style", "Palatino Linotype", "URW Palladio L", P052, Palatino, serif'],
    ['transitional', 'Bookish', 'Charter, "Bitstream Charter", "Sitka Text", Cambria, serif'],
    ['didone', 'Elegant', 'Didot, "Bodoni MT", "Noto Serif Display", "URW Palladio L", P052, Sylfaen, serif'],
    ['slab', 'Slab', 'Rockwell, "Rockwell Nova", "Roboto Slab", "DejaVu Serif", "Sitka Small", serif'],
    ['industrial', 'Industrial', 'Bahnschrift, "DIN Alternate", "Franklin Gothic Medium", "Nimbus Sans Narrow", sans-serif-condensed, sans-serif'],
    ['typewriter', 'Typewriter', '"American Typewriter", "Courier Prime", "Courier New", Courier, monospace'],
    ['hand', 'Handwritten', '"Segoe Print", "Bradley Hand", Chilanka, TSCu_Comic, casual, cursive'],
  ];
  const fontCss = key => (FONTS.find(f => f[0] === key) || FONTS[0])[2];

  /* ---------- covers: colours, gradients and patterns drawn by the browser ---------- */
  const g = (a, ...stops) => `linear-gradient(${a}deg, ${stops.join(', ')})`;
  const COVERS = [
    ['Colours', [
      ['c-red', 'Red', '#e16b5c'], ['c-orange', 'Orange', '#e8944a'], ['c-yellow', 'Yellow', '#e9c46a'], ['c-green', 'Green', '#5c9e7a'],
      ['c-teal', 'Teal', '#3f9c9c'], ['c-blue', 'Blue', '#4f7fc2'], ['c-purple', 'Purple', '#8669b8'], ['c-pink', 'Pink', '#d47a9e'],
      ['c-brown', 'Brown', '#9a7358'], ['c-sand', 'Sand', '#d9cbb3'], ['c-slate', 'Slate', '#5b6673'], ['c-ink', 'Ink', '#22262b'],
    ]],
    ['Gradients', [
      ['g-dawn', 'Dawn', g(120, '#f6d365', '#fda085')], ['g-sea', 'Sea', g(120, '#2b5876', '#4e4376')], ['g-mint', 'Mint', g(120, '#84fab0', '#8fd3f4')],
      ['g-dusk', 'Dusk', g(135, '#355c7d', '#6c5b7b', '#c06c84')], ['g-peach', 'Peach', g(120, '#ffecd2', '#fcb69f')], ['g-sky', 'Sky', g(180, '#a1c4fd', '#c2e9fb')],
      ['g-forest', 'Forest', g(135, '#134e5e', '#71b280')], ['g-ember', 'Ember', g(135, '#cb2d3e', '#ef473a', '#f9a03f')], ['g-lilac', 'Lilac', g(120, '#e0c3fc', '#8ec5fc')],
      ['g-night', 'Night', g(160, '#0f2027', '#203a43', '#2c5364')], ['g-rose', 'Rose', g(120, '#fbc2eb', '#a6c1ee')], ['g-lime', 'Lime', g(120, '#d4fc79', '#96e6a1')],
      ['g-sunset', 'Sunset', g(180, '#30336b', '#c0392b 70%', '#f39c12')], ['g-ocean', 'Ocean', g(180, '#48c6ef', '#1e3c72')], ['g-paper', 'Paper', g(135, '#f5f1e8', '#e3dccb')],
      ['g-aurora', 'Aurora', 'radial-gradient(120% 140% at 10% 0%, #5ee7df 0%, transparent 55%), radial-gradient(120% 140% at 90% 10%, #b490ca 0%, transparent 55%), #1b2a4a'],
    ]],
    ['Patterns', [
      ['p-dots', 'Dots', 'radial-gradient(#ffffff55 1.5px, transparent 1.6px) 0 0/18px 18px, #3d5a80'],
      ['p-grid', 'Grid', 'linear-gradient(#ffffff26 1px, transparent 1px) 0 0/28px 28px, linear-gradient(90deg, #ffffff26 1px, transparent 1px) 0 0/28px 28px, #2f4858'],
      ['p-stripes', 'Stripes', 'repeating-linear-gradient(45deg, #e9c46a 0 18px, #f4a261 18px 36px)'],
      ['p-lines', 'Lines', 'repeating-linear-gradient(0deg, #00000014 0 1px, transparent 1px 12px), #f1ece1'],
      ['p-checks', 'Checks', 'conic-gradient(#00000012 25%, transparent 0 50%, #00000012 0 75%, transparent 0) 0 0/36px 36px, #cfe1d6'],
      ['p-waves', 'Waves', 'radial-gradient(circle at 50% 100%, transparent 16px, #ffffff33 17px 19px, transparent 20px) 0 0/40px 22px, #6d597a'],
      ['p-diamonds', 'Diamonds', 'linear-gradient(135deg, #ffffff2b 25%, transparent 25%) -20px 0/40px 40px, linear-gradient(225deg, #ffffff2b 25%, transparent 25%) -20px 0/40px 40px, linear-gradient(315deg, #ffffff2b 25%, transparent 25%) 0 0/40px 40px, linear-gradient(45deg, #ffffff2b 25%, transparent 25%) 0 0/40px 40px, #b56576'],
      ['p-blueprint', 'Blueprint', 'linear-gradient(#ffffff40 1px, transparent 1px) 0 0/80px 80px, linear-gradient(90deg, #ffffff40 1px, transparent 1px) 0 0/80px 80px, linear-gradient(#ffffff1f 1px, transparent 1px) 0 0/16px 16px, linear-gradient(90deg, #ffffff1f 1px, transparent 1px) 0 0/16px 16px, #1d4e89'],
    ]],
  ];
  const coverMap = new Map(COVERS.flatMap(([, list]) => list.map(([k, , css]) => [k, css])));
  // A cover is stored as "css:<key>". Only keys from the list above are ever turned into CSS.
  const coverCss = cover => typeof cover === 'string' && cover.startsWith('css:') ? coverMap.get(cover.slice(4)) || '' : '';

  /* ---------- icons: emoji with search words ---------- */
  const E = (name, s) => [name, s.trim().split(/\s*\|\s*/).map(x => {const i = x.indexOf(' '); return [x.slice(0, i), x.slice(i + 1)]})];
  const ICONS = [
    E('Work', '📄 page document|📝 note memo write|📋 clipboard list|📌 pin|📎 clip attach|📁 folder|📂 open folder|🗂️ dividers index|🗃️ database files box|🗄️ cabinet archive|📅 calendar date|🗓️ planner schedule|⏰ alarm clock time|⏳ hourglass waiting|✅ done check|☑️ checkbox todo|❌ cross no|⚠️ warning|❗ important|❓ question|💡 idea light|🎯 target goal|🚀 rocket launch|🏁 finish flag|🔥 fire hot|⭐ star|✨ sparkles new|🏆 trophy win|🥇 medal first|📣 megaphone announce|📢 loudspeaker|🔔 bell notify|🔒 lock private|🔑 key access|🛠️ tools build|⚙️ settings gear|🧰 toolbox|🧪 test experiment|🔬 research microscope|🧭 compass guide|🗺️ map roadmap|🧩 puzzle piece|🪄 magic wand|🤖 robot ai|💻 laptop computer|🖥️ desktop|📱 phone mobile|⌨️ keyboard|🖨️ printer|🔗 link|📡 signal|🧠 brain knowledge|📚 books library|📖 book read|📗 green book|📘 blue book|📙 orange book|📕 red book|📓 notebook|📰 news|✏️ pencil edit|🖊️ pen|🖍️ crayon|📐 ruler design|🎨 palette art design|🖼️ picture image|📷 camera photo|🎥 video film|🎬 clapper|🎙️ microphone podcast|🎧 headphones|📦 package box ship|🚚 delivery truck|🏷️ label tag|🧾 receipt invoice|✉️ mail email|📨 inbox|📮 postbox|📞 phone call|💬 chat comment|🗣️ speaking|👥 people team|👤 person|🤝 handshake deal partner|🙌 celebrate|👋 wave hello welcome|👍 thumbs up|👀 eyes review|🫶 care'),
    E('Money', '💰 money bag|💸 spend cash|💵 dollar|💶 euro|💷 pound|💳 card payment|🏦 bank|📈 chart up growth|📉 chart down|📊 bar chart report|🧮 abacus count|🪙 coin|💎 gem value|⚖️ balance legal|🏛️ institution|📜 contract scroll|🖋️ sign|🏢 office company|🏭 factory|🏪 shop store|🛒 cart|🧑‍💼 manager|🧑‍💻 developer|🧑‍🔬 scientist|🧑‍🎨 designer|🧑‍🏫 teacher|🧑‍⚕️ doctor health|🧑‍🚀 astronaut|🧑‍🍳 cook'),
    E('Places', '🏠 home house|🏡 garden home|🏢 office|🏫 school|🏥 hospital|🏨 hotel|⛺ camp|🏝️ island|🏔️ mountain|🌋 volcano|🏖️ beach|🌍 europe africa world|🌎 americas world|🌏 asia world|🌐 globe web|🗽 new york|🗼 tower|🌉 bridge|✈️ plane travel|🚆 train|🚗 car|🚲 bike|⛵ sail|🚢 ship|🚁 helicopter|🛰️ satellite|🧳 luggage trip|🎫 ticket|🇪🇺 europe flag|🇺🇸 usa flag|🇬🇧 uk flag|🇩🇪 germany flag|🇫🇷 france flag|🇪🇸 spain flag|🇮🇹 italy flag'),
    E('Nature', '🌱 seedling grow|🌿 herb|🍀 clover luck|🌳 tree|🌲 pine|🌵 cactus|🌸 blossom|🌻 sunflower|🌹 rose|🍂 autumn leaf|🌊 wave|☀️ sun|🌙 moon|⭐ star|🌈 rainbow|☁️ cloud|⚡ lightning fast|❄️ snow|💧 drop water|🔥 fire|🌪️ storm|🐶 dog|🐱 cat|🦊 fox|🐻 bear|🐼 panda|🦁 lion|🐯 tiger|🐵 monkey|🦉 owl|🦅 eagle|🐝 bee|🦋 butterfly|🐢 turtle|🐙 octopus|🐬 dolphin|🐳 whale|🦄 unicorn|🐉 dragon'),
    E('Food', '☕ coffee|🍵 tea|🥤 drink|🍷 wine|🍺 beer|🥂 toast cheers|🍎 apple|🍋 lemon|🍓 strawberry|🥑 avocado|🥕 carrot|🌽 corn|🍞 bread|🥐 croissant|🥨 pretzel|🧀 cheese|🍕 pizza|🍔 burger|🌮 taco|🍣 sushi|🍜 noodles|🥗 salad|🍰 cake|🍪 cookie|🍫 chocolate|🍿 popcorn|🍽️ dinner plate'),
    E('Activity', '🎉 party celebrate|🎊 confetti|🎁 gift|🎈 balloon|🎂 birthday|🎮 game|🎲 dice|♟️ chess strategy|🎵 music|🎸 guitar|🎹 piano|🎭 theatre|🎤 sing|⚽ football soccer|🏀 basketball|🎾 tennis|🏃 run|🚴 cycle|🏋️ gym workout|💪 strong muscle|🧘 yoga calm|🏊 swim|⛷️ ski|🏕️ camping|🎣 fishing|🧗 climb'),
    E('Symbols', '❤️ heart love|🧡 orange heart|💛 yellow heart|💚 green heart|💙 blue heart|💜 purple heart|🖤 black heart|🤍 white heart|🔴 red circle|🟠 orange circle|🟡 yellow circle|🟢 green circle|🔵 blue circle|🟣 purple circle|⚫ black circle|⚪ white circle|🟥 red square|🟧 orange square|🟨 yellow square|🟩 green square|🟦 blue square|🟪 purple square|⬛ black square|⬜ white square|➕ plus|➖ minus|➡️ right arrow|⬅️ left arrow|⬆️ up arrow|⬇️ down arrow|🔄 sync repeat|♻️ recycle|♾️ infinity|#️⃣ hash|0️⃣ zero|1️⃣ one|2️⃣ two|3️⃣ three|4️⃣ four|5️⃣ five|🆕 new|🆗 ok|🔝 top|💯 hundred|💤 sleep|🚫 forbidden|🛑 stop'),
    E('Faces', '😀 grin happy|😄 smile|😁 beam|😂 joy laugh|🙂 slight smile|😉 wink|😊 blush|😍 love eyes|🤩 star struck|😎 cool|🤓 nerd|🧐 monocle|🤔 thinking|😴 sleepy|😅 sweat|😬 grimace|😢 cry sad|😡 angry|🤯 mind blown|🥳 party face|😇 angel|🤗 hug|🫡 salute|🤫 quiet|👻 ghost|💀 skull|👽 alien|🎃 pumpkin'),
  ];
  const searchIcons = q => {q = q.trim().toLowerCase(); const out = []; if (!q) return out; for (const [, list] of ICONS) for (const [e, w] of list) if (w.includes(q) && !out.includes(e)) out.push(e); return out};

  /* ---------- page templates, written in the app's own page format ---------- */
  const d = () => new Date().toISOString().slice(0, 10);
  const TEMPLATES = [
    {name: 'Meeting notes', icon: '📝', cover: 'css:g-sky', about: 'Agenda, notes, decisions and action items', content: () => `<callout icon="📅" color="gray_bg">\n\t**Date:** ${d()}  ·  **Attendees:** \n</callout>\n## Agenda\n1. \n1. \n## Notes\n- \n## Decisions\n- \n## Action items\n- [ ] \n- [ ] `},
    {name: 'Project brief', icon: '🎯', cover: 'css:g-dusk', about: 'Goal, scope, plan and risks on one page', content: () => `<callout icon="💡" color="gray_bg">\n\tOne sentence: what are we doing and why now?\n</callout>\n## Goal\n\n## Success looks like\n- \n## In scope\n- \n## Out of scope\n- \n## Plan\n- [ ] Kick-off\n- [ ] First version\n- [ ] Review\n- [ ] Launch\n## Risks and open questions\n- \n## People\n- **Owner:** \n- **Team:** `},
    {name: 'Weekly plan', icon: '🗓️', cover: 'css:g-mint', about: 'Priorities and a list for each day', content: () => `## Top three this week\n1. \n1. \n1. \n## Monday\n- [ ] \n## Tuesday\n- [ ] \n## Wednesday\n- [ ] \n## Thursday\n- [ ] \n## Friday\n- [ ] \n---\n## Notes\n`},
    {name: 'To-do list', icon: '✅', cover: 'css:c-green', about: 'Now, next and later', content: () => `## Now\n- [ ] \n- [ ] \n## Next\n- [ ] \n## Later\n- [ ] \n## Done\n- [x] Create this list`},
    {name: 'Decision record', icon: '⚖️', cover: 'css:c-slate', about: 'What was decided, why, and what else was considered', content: () => `<callout icon="✅" color="gray_bg">\n\t**Decision:** \n</callout>\n**Date:** ${d()}  ·  **Decided by:** \n## Context\n\n## Options considered\n1. \n1. \n## Why this one\n\n## Consequences\n- \n## Revisit when\n`},
    {name: 'One-on-one', icon: '🤝', cover: 'css:g-peach', about: 'A running page for regular check-ins', content: () => `## ${d()}\n### How are things?\n- \n### Topics\n- \n### Feedback\n- \n### Follow-ups\n- [ ] \n---\n> Add a new dated section at the top for each meeting.`},
    {name: 'Product spec', icon: '🧩', cover: 'css:p-blueprint', about: 'Problem, users, requirements and rollout', content: () => `## Problem\n\n## Who has it\n- \n## Proposed solution\n\n## Requirements\n- [ ] Must: \n- [ ] Should: \n- [ ] Could: \n## Not doing\n- \n## Design\n\n## Rollout\n1. \n1. \n## How we will know it worked\n- `},
    {name: 'Retrospective', icon: '🔄', cover: 'css:g-lilac', about: 'What went well, what did not, what to change', content: () => `## Went well\n- \n## Did not go well\n- \n## Ideas\n- \n## We will change\n- [ ] \n- [ ] `},
    {name: 'Reading list', icon: '📚', cover: 'css:g-paper', about: 'To read, reading and finished', content: () => `## To read\n- [ ] \n## Reading\n- [ ] \n## Finished\n- [x] \n## Notes and quotes\n> `},
    {name: 'Onboarding checklist', icon: '👋', cover: 'css:g-dawn', about: 'First day, first week, first month', content: () => `<callout icon="👋" color="gray_bg">\n\tWelcome! Work through this list and ask anything along the way.\n</callout>\n## First day\n- [ ] Accounts and access\n- [ ] Meet the team\n- [ ] Read the handbook\n## First week\n- [ ] \n- [ ] \n## First month\n- [ ] \n## People to meet\n- \n## Useful links\n- `},
    {name: 'Team home', icon: '🏠', cover: 'css:g-ocean', about: 'A front page for a team or a company', content: () => `<callout icon="🧭" color="gray_bg">\n\tWhat this team does, in one or two sentences.\n</callout>\n## About\n- Mission\n- People\n- How we work\n## Now\n- [ ] Current priority\n- [ ] Current priority\n## Policies\n- \n## Links\n- `},
    {name: 'Goals (OKRs)', icon: '📈', cover: 'css:g-forest', about: 'Objectives with measurable key results', content: () => `## Objective 1: \n- [ ] Key result: \n- [ ] Key result: \n- [ ] Key result: \n## Objective 2: \n- [ ] Key result: \n- [ ] Key result: \n## Objective 3: \n- [ ] Key result: \n- [ ] Key result: \n---\n## Check-in notes\n- ${d()}: `},
    {name: 'Journal', icon: '📓', cover: 'css:p-lines', about: 'A dated entry with prompts', content: () => `## ${d()}\n### Today\n\n### Grateful for\n- \n### On my mind\n- \n### Tomorrow\n- [ ] `},
    {name: 'Bug report', icon: '🐞', cover: 'css:c-red', about: 'Steps, expected and actual result', content: () => `**Reported:** ${d()}  ·  **Severity:** \n## What happened\n\n## Steps to reproduce\n1. \n1. \n1. \n## Expected\n\n## Actual\n\n## Environment\n- \n## Fix\n- [ ] Reproduced\n- [ ] Fixed\n- [ ] Verified`},
  ];


  /* ---------- ready-made databases: properties, views (table, board, calendar, timeline…) and a few example rows ---------- */
  const day = n => {const x = new Date(); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10)};
  const o = (...names) => names.map(n => {const [name, color] = n.split(':'); return {name, color: color || 'gray'}});
  const STATUS = o('Not started:gray', 'In progress:blue', 'Done:green');
  const DATABASES = [
    {name: 'Tasks', icon: '✅', about: 'To-dos with owner, priority and due date', schema: {Name: {type: 'title'}, Status: {type: 'status', options: STATUS}, Priority: {type: 'select', options: o('High:red', 'Medium:yellow', 'Low:gray')}, Owner: {type: 'person'}, Due: {type: 'date'}, Tags: {type: 'multi_select', options: []}},
      views: [{name: 'All tasks', type: 'table'}, {name: 'Board', type: 'board', groupBy: 'Status'}, {name: 'By priority', type: 'board', groupBy: 'Priority'}, {name: 'Calendar', type: 'calendar'}],
      rows: () => [['Write the plan', {Status: 'In progress', Priority: 'High', Due: {start: day(2)}}], ['Review with the team', {Status: 'Not started', Priority: 'Medium', Due: {start: day(5)}}], ['Set up this board', {Status: 'Done', Priority: 'Low', Due: {start: day(0)}}]]},
    {name: 'Projects', icon: '🎯', about: 'Projects with dates on a timeline', schema: {Name: {type: 'title'}, Status: {type: 'status', options: o('Planned:gray', 'Active:blue', 'Paused:yellow', 'Shipped:green')}, Lead: {type: 'person'}, Dates: {type: 'date'}, Team: {type: 'multi_select', options: []}, Summary: {type: 'text'}},
      views: [{name: 'Projects', type: 'table'}, {name: 'Timeline', type: 'timeline'}, {name: 'By status', type: 'board', groupBy: 'Status'}, {name: 'Gallery', type: 'gallery'}],
      rows: () => [['Website refresh', {Status: 'Active', Dates: {start: day(-7), end: day(21)}, Summary: 'New home page and pricing page'}], ['Customer interviews', {Status: 'Planned', Dates: {start: day(10), end: day(24)}}], ['Onboarding emails', {Status: 'Shipped', Dates: {start: day(-30), end: day(-9)}}]]},
    {name: 'Content calendar', icon: '🗓️', about: 'Posts and campaigns on a calendar', schema: {Title: {type: 'title'}, Status: {type: 'status', options: o('Idea:gray', 'Drafting:yellow', 'Scheduled:blue', 'Published:green')}, Channel: {type: 'select', options: o('Blog:blue', 'Newsletter:purple', 'Social:pink', 'Video:orange')}, 'Publish date': {type: 'date'}, Author: {type: 'person'}, Link: {type: 'url'}},
      views: [{name: 'Calendar', type: 'calendar'}, {name: 'Pipeline', type: 'board', groupBy: 'Status'}, {name: 'By channel', type: 'board', groupBy: 'Channel'}, {name: 'All', type: 'table'}],
      rows: () => [['Launch announcement', {Status: 'Scheduled', Channel: 'Blog', 'Publish date': {start: day(3)}}], ['Monthly newsletter', {Status: 'Drafting', Channel: 'Newsletter', 'Publish date': {start: day(9)}}], ['Behind the scenes clip', {Status: 'Idea', Channel: 'Video', 'Publish date': {start: day(16)}}]]},
    {name: 'Events', icon: '🎉', about: 'Meetings, deadlines and events by date', schema: {Name: {type: 'title'}, Date: {type: 'date'}, Type: {type: 'select', options: o('Meeting:blue', 'Deadline:red', 'Event:purple', 'Time off:green')}, Where: {type: 'text'}, People: {type: 'person'}},
      views: [{name: 'Calendar', type: 'calendar'}, {name: 'Timeline', type: 'timeline'}, {name: 'List', type: 'list'}, {name: 'Table', type: 'table'}],
      rows: () => [['Team planning', {Date: {start: day(1)}, Type: 'Meeting', Where: 'Main room'}], ['Quarter closes', {Date: {start: day(12)}, Type: 'Deadline'}], ['Offsite', {Date: {start: day(20), end: day(22)}, Type: 'Event'}]]},
    {name: 'Contacts', icon: '👥', about: 'People and companies with a deal stage', schema: {Name: {type: 'title'}, Company: {type: 'text'}, Stage: {type: 'status', options: o('Lead:gray', 'Contacted:yellow', 'In talks:blue', 'Won:green', 'Lost:red')}, Email: {type: 'email'}, Phone: {type: 'phone_number'}, 'Last contact': {type: 'date'}, Owner: {type: 'person'}, Notes: {type: 'text'}},
      views: [{name: 'All contacts', type: 'table'}, {name: 'Pipeline', type: 'board', groupBy: 'Stage'}, {name: 'Follow-ups', type: 'calendar'}],
      rows: () => [['Alex Example', {Company: 'Example Ltd', Stage: 'In talks', Email: 'alex@example.com', 'Last contact': {start: day(-2)}}], ['Sam Sample', {Company: 'Sample Inc', Stage: 'Lead', Email: 'sam@example.com'}]]},
    {name: 'Roadmap', icon: '🗺️', about: 'Features by quarter, on a timeline', schema: {Feature: {type: 'title'}, Status: {type: 'status', options: o('Considering:gray', 'Planned:yellow', 'Building:blue', 'Released:green')}, Quarter: {type: 'select', options: o('Q1:blue', 'Q2:green', 'Q3:yellow', 'Q4:orange')}, Dates: {type: 'date'}, Owner: {type: 'person'}, Impact: {type: 'select', options: o('High:red', 'Medium:yellow', 'Low:gray')}},
      views: [{name: 'Timeline', type: 'timeline'}, {name: 'By status', type: 'board', groupBy: 'Status'}, {name: 'By quarter', type: 'board', groupBy: 'Quarter'}, {name: 'Table', type: 'table'}],
      rows: () => [['File upload', {Status: 'Building', Quarter: 'Q1', Dates: {start: day(-5), end: day(20)}, Impact: 'High'}], ['Public links', {Status: 'Planned', Quarter: 'Q2', Dates: {start: day(25), end: day(55)}, Impact: 'Medium'}]]},
    {name: 'Bug tracker', icon: '🐞', about: 'Issues by severity and status', schema: {Issue: {type: 'title'}, Status: {type: 'status', options: o('New:gray', 'Confirmed:yellow', 'Fixing:blue', 'Fixed:green', 'Will not fix:red')}, Severity: {type: 'select', options: o('Critical:red', 'Major:orange', 'Minor:yellow')}, Reported: {type: 'date'}, Assignee: {type: 'person'}, Area: {type: 'multi_select', options: []}},
      views: [{name: 'Open issues', type: 'table'}, {name: 'Board', type: 'board', groupBy: 'Status'}, {name: 'By severity', type: 'board', groupBy: 'Severity'}],
      rows: () => [['Example: menu closes too early', {Status: 'Fixed', Severity: 'Major', Reported: {start: day(-1)}}]]},
    {name: 'Meeting log', icon: '📝', about: 'One row per meeting; notes live inside each row', schema: {Meeting: {type: 'title'}, Date: {type: 'date'}, Type: {type: 'select', options: o('Team:blue', 'One-on-one:green', 'Customer:purple', 'Board:orange')}, Attendees: {type: 'person'}, 'Follow-up needed': {type: 'checkbox'}},
      views: [{name: 'Latest', type: 'table'}, {name: 'Calendar', type: 'calendar'}, {name: 'By type', type: 'board', groupBy: 'Type'}],
      rows: () => [['Weekly team meeting', {Date: {start: day(0)}, Type: 'Team'}]]},
    {name: 'Hiring pipeline', icon: '🧑‍💼', about: 'Candidates by stage', schema: {Candidate: {type: 'title'}, Role: {type: 'select', options: []}, Stage: {type: 'status', options: o('Applied:gray', 'Screen:yellow', 'Interview:blue', 'Offer:purple', 'Hired:green', 'Declined:red')}, Email: {type: 'email'}, 'Next step': {type: 'date'}, Interviewer: {type: 'person'}, Notes: {type: 'text'}},
      views: [{name: 'Pipeline', type: 'board', groupBy: 'Stage'}, {name: 'All candidates', type: 'table'}, {name: 'Interviews', type: 'calendar'}],
      rows: () => [['Example candidate', {Stage: 'Screen', 'Next step': {start: day(4)}}]]},
    {name: 'Reading list', icon: '📚', about: 'Books and articles with a rating', schema: {Title: {type: 'title'}, Author: {type: 'text'}, Status: {type: 'status', options: o('To read:gray', 'Reading:blue', 'Finished:green')}, Kind: {type: 'select', options: o('Book:blue', 'Article:green', 'Paper:purple', 'Podcast:orange')}, Rating: {type: 'select', options: o('★★★★★:yellow', '★★★★:yellow', '★★★:yellow', '★★:gray', '★:gray')}, Link: {type: 'url'}, Finished: {type: 'date'}},
      views: [{name: 'Shelf', type: 'gallery'}, {name: 'By status', type: 'board', groupBy: 'Status'}, {name: 'Table', type: 'table'}],
      rows: () => [['An example book', {Author: 'A. Writer', Status: 'Reading', Kind: 'Book'}]]},
    {name: 'Inventory', icon: '📦', about: 'Items, quantity and location', schema: {Item: {type: 'title'}, Quantity: {type: 'number'}, Location: {type: 'select', options: []}, Category: {type: 'multi_select', options: []}, 'Reorder at': {type: 'number'}, 'Last checked': {type: 'date'}},
      views: [{name: 'All items', type: 'table'}, {name: 'By location', type: 'board', groupBy: 'Location'}, {name: 'Cards', type: 'gallery'}],
      rows: () => [['Example item', {Quantity: 12, 'Reorder at': 5, 'Last checked': {start: day(0)}}]]},
    {name: 'Goals', icon: '📈', about: 'Objectives with progress and a target date', schema: {Goal: {type: 'title'}, Status: {type: 'status', options: o('On track:green', 'At risk:yellow', 'Off track:red', 'Done:blue')}, Owner: {type: 'person'}, 'Progress %': {type: 'number'}, Target: {type: 'date'}, Area: {type: 'select', options: []}},
      views: [{name: 'Goals', type: 'table'}, {name: 'By status', type: 'board', groupBy: 'Status'}, {name: 'Timeline', type: 'timeline'}],
      rows: () => [['Example goal', {Status: 'On track', 'Progress %': 40, Target: {start: day(60)}}]]},
  ];

  /* ---------- embeds: paste a link from one of these services and it is shown in place ---------- */
  const EMBEDS = [
    ['YouTube', /^https:\/\/(?:www\.)?(?:youtube\.com\/watch\?(?:.*&)?v=|youtu\.be\/)([\w-]{6,})/, m => `https://www.youtube-nocookie.com/embed/${m[1]}`],
    ['Vimeo', /^https:\/\/(?:www\.)?vimeo\.com\/(\d+)/, m => `https://player.vimeo.com/video/${m[1]}`],
    ['Loom', /^https:\/\/(?:www\.)?loom\.com\/share\/([\w-]+)/, m => `https://www.loom.com/embed/${m[1]}`],
    ['Figma', /^https:\/\/(?:www\.)?figma\.com\/(?:file|design|proto|board)\//, m => `https://www.figma.com/embed?embed_host=share&url=${encodeURIComponent(m.input)}`],
    ['Google Docs', /^https:\/\/docs\.google\.com\/(document|spreadsheets|presentation)\/d\/([\w-]+)/, m => `https://docs.google.com/${m[1]}/d/${m[2]}/preview`],
    ['Google Drive', /^https:\/\/drive\.google\.com\/file\/d\/([\w-]+)/, m => `https://drive.google.com/file/d/${m[1]}/preview`],
    ['Google Maps', /^https:\/\/www\.google\.com\/maps\/embed\?/, m => m.input],
    ['Spotify', /^https:\/\/open\.spotify\.com\/(track|album|playlist|episode|show)\/([\w]+)/, m => `https://open.spotify.com/embed/${m[1]}/${m[2]}`],
    ['CodePen', /^https:\/\/codepen\.io\/([\w-]+)\/pen\/([\w-]+)/, m => `https://codepen.io/${m[1]}/embed/${m[2]}?default-tab=result`],
    ['Miro', /^https:\/\/miro\.com\/app\/board\/([\w=-]+)/, m => `https://miro.com/app/live-embed/${m[1]}/`],
    ['Airtable', /^https:\/\/airtable\.com\/(?:embed\/)?(shr[\w]+)/, m => `https://airtable.com/embed/${m[1]}`],
    ['Typeform', /^https:\/\/([\w-]+)\.typeform\.com\/to\/([\w-]+)/, m => m.input],
    ['Calendly', /^https:\/\/calendly\.com\/[\w-]+/, m => m.input],
    ['Canva', /^https:\/\/www\.canva\.com\/design\/([\w-]+)\/([\w-]+)\/view/, m => m.input.split('?')[0] + '?embed'],
  ];
  // Returns the address to show in a frame, or '' when the link is not from a known service (it then stays a plain link).
  const embedSrc = url => {if (window.NO_EMBEDS || typeof url !== 'string') return ''; for (const [, re, to] of EMBEDS) {const m = url.match(re); if (m) return to(m)} return ''};

  window.LIB = {FONTS, fontCss, COVERS, coverCss, ICONS, searchIcons, TEMPLATES, DATABASES, EMBEDS, embedSrc};
})();
