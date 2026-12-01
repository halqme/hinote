// The chart module behind bars(), lines(), areas(), and dots(): each step is
// data, which this module defines on the server and in the page alike.
import { chartModule } from "./module.ts";
import { described } from "./spec.ts";

export default chartModule(import.meta.url, described);
