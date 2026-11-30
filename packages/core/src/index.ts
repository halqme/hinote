// Kept as a reference so the published declarations carry the types of
// `with { type: "text" }` CSS imports to the app.
// oxlint-disable-next-line typescript/triple-slash-reference
/// <reference path="./css-module.d.ts" preserve="true" />
export { Hinote } from "./deck/deck.ts";
export type {
  Aspect,
  Hinote as Deck,
  DeckOptions,
  DocumentOptions,
} from "./deck/deck.ts";
export type { CssInput, CssSource } from "./deck/css.ts";
export { Card, Center, Column, Flow, Grid, Row } from "./components/layout.tsx";
export type {
  Align,
  CardProps,
  FlowProps,
  Gap,
  GridProps,
  Justify,
  LayoutProps,
} from "./components/layout.tsx";
export { Contents } from "./components/contents.tsx";
export type { ContentsProps } from "./components/contents.tsx";
export { Progress, SectionBar, SectionDots } from "./components/indicators.tsx";
export type { IndicatorProps } from "./components/indicators.tsx";
export { Cite, References } from "./components/cite.tsx";
export type { CiteProps, ReferencesProps } from "./components/cite.tsx";
export { Link } from "./components/link.tsx";
export type { LinkProps } from "./components/link.tsx";
export { Table } from "./components/table.tsx";
export type { TableProps } from "./components/table.tsx";
export { createSlide } from "./deck/create.ts";
export type { SlideInput } from "./deck/create.ts";
export type { ContentsEntry, SlideContext, Theme } from "@hinote/types";
export type { Slide, SlideOptions, SlideRender } from "./deck/slide.ts";
export { Script } from "./components/script.tsx";
export type { ScriptProps } from "./components/script.tsx";
export { Morph } from "./components/morph.tsx";
export type { MorphProps } from "./components/morph.tsx";
export { States } from "./components/states.tsx";
export type { StatesProps } from "./components/states.tsx";
export { Play, Step } from "./components/step.tsx";
export type {
  PlayProps,
  StepEffect,
  StepProps,
  Tag,
} from "./components/step.tsx";
export { themes } from "./deck/theme.ts";
export type { Transition, TransitionName } from "./deck/transition.ts";
