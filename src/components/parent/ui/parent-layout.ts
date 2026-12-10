/**
 * Desktop two-column layout for parent screens. Below `lg` it is a plain
 * flex column (DOM order = phone order); from `lg` it becomes a grid with a
 * wide main column and a fixed side column. Put the content in the two
 * `parentColumnClasses` wrappers; when the phone order interleaves the
 * columns, give the items `order-*` classes (they only take effect below `lg`).
 */
export const parentSplitClasses =
  "flex flex-col gap-5 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(18rem,24rem)] lg:items-start lg:gap-6";

/**
 * Column wrappers for `parentSplitClasses`. Below `lg` they are
 * `display: contents`, so their children join the outer flex column and can
 * be re-ordered with `order-*` to keep the phone order unchanged; from `lg`
 * each is a real stacked column.
 */
export const parentColumnClasses = {
  main: "contents lg:col-start-1 lg:row-start-1 lg:flex lg:min-w-0 lg:flex-col lg:gap-5",
  side: "contents lg:col-start-2 lg:row-start-1 lg:flex lg:min-w-0 lg:flex-col lg:gap-5",
} as const;
