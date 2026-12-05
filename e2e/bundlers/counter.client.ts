// A widget for the page: it marks its slide once it runs.
import { clientModule } from "@hinotejs/core";

export default clientModule(import.meta.url, (hinote) => {
  hinote.mount(".counter", (element) => {
    element.textContent = "ran";
  });
});
