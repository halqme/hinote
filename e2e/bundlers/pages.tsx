// Three slides with page numbers, entered by a slow slide and a slow zoom, so
// a test can look at the page while a transition runs.
import { Hinote } from "@hinotejs/core";

export default new Hinote({
  document: { pageNumber: true },
  transition: { name: "slide", duration: 4000 },
})
  .slide(<h1>One</h1>)
  .slide(<h1>Two</h1>)
  .slide({ transition: { name: "zoom", duration: 4000 } }, <h1>Three</h1>);
