// Kept as a reference so the published declarations carry the types of
// `with { type: "text" }` CSS imports to the app.
// oxlint-disable-next-line typescript/triple-slash-reference
/// <reference path="./css-module.d.ts" preserve="true" />
export { Hinote, hinote } from "./deck/deck.ts";
export { presenter } from "./deck/presenter.ts";
export type { PresenterOptions } from "./deck/presenter.ts";
export { sync } from "./deck/sync.ts";
export type { SyncOptions } from "./deck/sync.ts";
export type {
  AnyHinote,
  Aspect,
  DeckOptions,
  DocumentOptions,
  HinoteEnv,
  HinoteOptions,
  SlideBody,
} from "./deck/deck.ts";
export type { CssInput, CssSource } from "./deck/css.ts";
export { Center, Column, Row } from "./components/flex.tsx";
export type { Align, FlexProps, Gap, Justify } from "./components/flex.tsx";
export { Card, Flow, Grid } from "./components/panels.tsx";
export type { CardProps, FlowProps, GridProps } from "./components/panels.tsx";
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
export type { ContentsEntry, SlideContext, Theme } from "@hinotejs/types";
// What a client module's setup receives, and what it reports.
export type { HinoteClient, Observed, Position, Role } from "@hinotejs/types";
export type {
  Layout,
  LayoutProps,
  Slide,
  SlideOptions,
  SlideRender,
} from "./deck/slide.ts";
export { Script } from "./components/script.tsx";
export { clientModule } from "./components/client-module.ts";
export type { ClientModule } from "./components/client-module.ts";
export {
  observeSignal,
  positionSignal,
  renderInto,
} from "./components/signals.ts";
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
