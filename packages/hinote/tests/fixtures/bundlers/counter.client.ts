// An ordinary <Script> file: it marks its slide once it runs.
declare const hinote: import("@hinote/types").HinoteClient;

hinote.mount(".counter", (element) => {
  element.textContent = "ran";
});
