# Recipes

## An image beside the text

```tsx
app.slide(
  {
    css: "& { display: grid; grid-template-columns: 40% 1fr; gap: var(--hinote-space-safe); } .photo { margin: calc(-1 * var(--hinote-space-safe)); margin-right: 0; }",
  },
  <>
    <div
      class="photo"
      data-hinote-bleed
      style="background: url(./photo.jpg) center / cover"
    />
    <Column gap={3}>
      <h2>Title</h2>
      <p>Body</p>
    </Column>
  </>,
);
```

The slide keeps its `spacing.safe` padding, so the title sits where it does on every other slide. The photo pulls out to the edges with a negative margin of the same size, and `data-hinote-bleed` tells `snapshot` the bleed is intended.

## A headline, its lead, and the body

```tsx
<Column gap={4}>
  <h2>Size does not explain the gap</h2>
  <p>Small and large teams ship at the same pace.</p>
  <Row gap={4}>...</Row>
</Column>
```

Write it once as a component of the deck, so the headline sits in the same place on every slide. When a step in the lead comments on steps in the body, give each of them `at`: a step without `at` counts on from the steps before it in the HTML, and the lead comes first.

```tsx
<Step as="p" at={3}>April went from 160 to 310 visits.</Step>
<ul>
  <Step as="li" at={1}>March</Step>
  <Step as="li" at={2}>April</Step>
</ul>
```

## Two columns

```tsx
<Row gap={4} align="start">
  <Column>
    <h3>Before</h3>...
  </Column>
  <Column>
    <h3>After</h3>...
  </Column>
</Row>
```

## Aligned cards

When headings wrap to different heights, put the cards in a `Grid` so subgrid lines up the rows:

```tsx
<Grid columns={2} gap={3}>
  <Card>
    <h3>Short title</h3>
    <p>Finding A</p>
  </Card>
  <Card>
    <h3>A longer title that wraps to two lines</h3>
    <p>Finding B</p>
  </Card>
  <Card span={2}>
    <h3>Full-width note</h3>
    <p>Spans both columns</p>
  </Card>
</Grid>
```

## Data from a file

```tsx
import { readFile } from "node:fs/promises";

export default new Hinote().slide(async () => {
  const rows = JSON.parse(
    await readFile(new URL("../data/rows.json", import.meta.url), "utf8"),
  );
  return (
    <table>
      {rows.map((r) => (
        <tr>
          <td>{r.name}</td>
          <td>{r.value}</td>
        </tr>
      ))}
    </table>
  );
});
```

## A chart

Draw an SVG on the server from the data, or add a client module with `<Script module>` for one that responds to clicks; `hinote skills` lists a package for charts that animate. The presenter can switch what every page shows with `hinote.send`:

```tsx
// chart.client.tsx
/** @jsxImportSource hono/jsx/dom */
import { clientModule, renderInto } from "hinote";
import { effect, signal } from "hono/jsx/signal";

export default clientModule(import.meta.url, (hinote) => {
  // Kept for the whole talk, so a chart that enters again shows the last mode.
  const mode = signal("all");
  hinote.on("chart:mode", (next) => {
    mode.value = String(next);
  });

  hinote.mount("[data-roast]", (bar) =>
    effect(() => {
      const on = mode.value === "all" || bar.dataset.roast === mode.value;
      bar.style.opacity = on ? "1" : "0.15";
    }),
  );

  if (hinote.role === "presenter")
    hinote.mount(".chart-slot", (slot) =>
      renderInto(
        <button
          type="button"
          onClick={() => hinote.send("chart:mode", "manual")}
        >
          Manual
        </button>,
        slot,
      ),
    );
});
```

## Reveal a figure and its caption together

```tsx
<Step>Figure</Step>
<Step at={1}>Caption</Step>
<Step>Next point</Step>
```
