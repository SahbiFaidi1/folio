# Formulas, rollups and relations

Formula and rollup properties are worked out from each row's other values every time a view draws. They sort, filter and search like any other column. The engine is [web/formula.js](../web/formula.js); its tests are [test/formula.test.mjs](../test/formula.test.mjs).

## Adding one

Use **＋ Property** and pick `formula`, `rollup` or `relation`. The settings open straight away. To change them later, click the column header and choose **Edit formula**, **Edit rollup** or **Relation settings**.

The formula editor shows the result for the first row as you type, lists the table's properties (click one to insert it), and refuses to save a formula it cannot read. `Cmd/Ctrl+Enter` saves.

## The language

| | Example |
|---|---|
| A property of this row | `prop("Price")` |
| Arithmetic | `prop("Price") * prop("Qty") - 5`, `2 ^ 10`, `17 % 5` |
| Comparison | `==`, `!=`, `<`, `<=`, `>`, `>=` |
| Logic | `and`, `or`, `not` (or `&&`, `\|\|`, `!`) |
| Choice | `if(prop("Done"), "✓", "")`, `prop("Qty") > 3 ? "bulk" : "single"`, `ifs(a, x, b, y, z)` |
| Text joins with `+` | `"Total: " + prop("Price")` |
| Methods | `prop("Name").upper()`, `prop("Tags").length()` |
| Lists | `[1, 2, 3]`, `prop("Tags").map(upper(current))`, `prop("Items").filter(current.prop("Price") > 3)` |
| Names | `let(total, prop("Price") * prop("Qty"), total * 1.19)`, `lets(a, 1, b, a + 1, a + b)` |
| Related rows | `prop("Items").map(current.prop("Price")).sum()` |
| Comments | `/* like this */` |

`current` is the item being looked at inside `map`, `filter`, `find`, `findIndex`, `some` and `every`; `index` is its position.

### Functions

- **Text**: `concat`, `join`, `length`, `contains`, `test` (case-insensitive contains), `replace`, `replaceAll`, `lower`, `upper`, `trim`, `split`, `slice`, `substring`, `repeat`, `padStart`, `padEnd`, `format`, `toNumber`, `link`, `style`, `unstyle`
- **Numbers**: `add`, `subtract`, `multiply`, `divide`, `mod`, `pow`, `abs`, `sqrt`, `cbrt`, `exp`, `ln`, `log10`, `log2`, `sign`, `ceil`, `floor`, `round(x, places)`, `sum`, `min`, `max`, `mean`/`average`, `median`, `pi`, `e`
- **Dates**: `now`, `today`, `dateAdd`, `dateSubtract`, `dateBetween`, `dateRange`, `dateStart`, `dateEnd`, `formatDate`, `parseDate`, `fromTimestamp`, `timestamp`, `year`, `month`, `date`, `day`, `week`, `hour`, `minute`. Units: `years`, `quarters`, `months`, `weeks`, `days`, `hours`, `minutes`. `formatDate` takes `YYYY`, `MMMM`, `MMM`, `MM`, `M`, `DD`, `D`, `Do`, `dddd`, `ddd`, `HH`, `hh`, `mm`, `A`, `Q`, `W`; text in `[brackets]` is kept as is.
- **Lists**: `at`, `first`, `last`, `reverse`, `sort`, `unique`, `flat`, `count`, `map`, `filter`, `find`, `findIndex`, `some`, `every`
- **Logic**: `if`, `ifs`, `and`, `or`, `not`, `empty`, `let`, `lets`
- **Rows**: `prop`, `id`

## Rollups

A rollup takes a relation on this table and a property of the related rows, then one calculation: show original, show unique values, count all, count values, count unique values, count empty, count not empty, percent empty, percent not empty, sum, average, median, min, max, range, earliest date, latest date, date range (in days), checked, unchecked, percent checked, percent unchecked.

A formula can use a rollup, and a rollup can use a formula on the related rows.

## Relations

A relation points at one database. **Show on the related database too** adds the matching property there and keeps both sides in step: link a row from either side and the other side updates. Turning it on also fills in the links made before.

## Safety and limits

Formulas are parsed and run by Folio, never handed to the browser's `eval`. A formula can only call the functions above and read rows through `prop`. Each run has a budget (200,000 steps, text up to 100,000 characters, lists up to 10,000 items, nesting up to 120 levels), so a runaway formula shows an error instead of freezing the page. A formula that refers to itself, directly or through other formulas, shows "This formula refers to itself."

## Imported databases

Notion's Markdown and CSV export carries the values of formulas and rollups but not their definitions, so imported ones show the values they had. To make one live, click its column header, choose **Turn into formula** and write the formula; the imported values stay until you save it. Relation columns are imported as real relations, two-way when both sides were exported.
