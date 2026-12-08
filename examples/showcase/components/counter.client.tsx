/** @jsxImportSource hono/jsx/dom */
import { clientModule, observeSignal, renderInto } from "hinote";

export default clientModule(import.meta.url, (hinote) => {
  hinote.mount(".counter", (el) => {
    const state = observeSignal(hinote, el);
    const Count = () => <>{state.value.active ? state.value.step * 100 : 0}</>;
    return renderInto(<Count />, el);
  });
});
