/** @jsxImportSource hono/jsx/dom */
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
