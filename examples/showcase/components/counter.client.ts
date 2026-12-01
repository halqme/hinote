import { clientModule } from "hinote";

export default clientModule(import.meta.url, (hinote) => {
  hinote.mount(".counter", (el) => {
    hinote.observe(el, ({ active, step }) => {
      el.textContent = active ? String(step * 100) : "0";
    });
  });
});
