/** @jsxImportSource hono/jsx/dom */
// A widget for the page, on Hono's signals: it shows how many of its steps
// are out on which slide, and renders again as either changes. It works only
// when the bundle gives the widget and hono/jsx/dom one hono.
import {
  clientModule,
  observeSignal,
  positionSignal,
  renderInto,
} from "@hinotejs/core";

export default clientModule(import.meta.url, (hinote) => {
  const position = positionSignal(hinote);
  hinote.mount(".counter", (element) => {
    const state = observeSignal(hinote, element);
    const Count = () => (
      <>{`${state.value.step}/${state.value.steps} on ${position.value.slide}`}</>
    );
    return renderInto(<Count />, element);
  });
});
