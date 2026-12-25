import type { ClientMessage, Lang, Messages, PlayerView } from "@game/protocol";

export type Whisper = { round: number; fromName: string; text: string };

/** Local UI state that the server does not track. Reset on phase change. */
export type Draft = {
  ready?: boolean;
};

export type Context = {
  lang: Lang;
  t: Messages;
  view: PlayerView;
  draft: Draft;
  whispers: Whisper[];
  send: (message: ClientMessage) => void;
  change: (next: Partial<Draft>) => void;
};
