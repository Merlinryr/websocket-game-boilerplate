export type PlayerId = number;

export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 6;
export const CHOICES = ["low", "mid", "high"] as const;
export type Choice = (typeof CHOICES)[number];

export const BOT_KINDS = ["random", "bold", "cautious"] as const;
export type BotKind = (typeof BOT_KINDS)[number];

export type GameConfig = { rounds: number; turnSeconds: number };
export const DEFAULT_CONFIG: GameConfig = { rounds: 3, turnSeconds: 0 };

export type Player = {
  id: PlayerId;
  name: string;
  score: number;
  secretBonus: number;
  choice?: Choice;
  ready: boolean;
};

export type Phase =
  | { at: "discuss" }
  | { at: "choose" }
  | { at: "over"; winners: PlayerId[] };

export type State = {
  config: GameConfig;
  round: number;
  phase: Phase;
  players: Player[];
  inactive?: PlayerId[];
  rng: number;
  /** Fixed draws used before the PRNG (scenarios and tests only). */
  fixed: number[];
};

export type Command =
  | { type: "choose"; choice: Choice }
  | { type: "ready" }
  | { type: "unready" };

export type RevealEntry = {
  player: PlayerId;
  choice: Choice;
  base: number;
  clashed: boolean;
  die: number;
  total: number;
};

export type Score = {
  player: PlayerId;
  score: number;
  secretBonus: number;
  total: number;
};

/** `secretBonus` events are private to `player` until the game ends. */
export type GameEvent =
  | { type: "round"; round: number }
  | { type: "reveal"; round: number; entries: RevealEntry[] }
  | { type: "scored"; round: number; winners: PlayerId[]; gains: { player: PlayerId; points: number }[] }
  | { type: "secretBonus"; player: PlayerId; bonus: number }
  | { type: "over"; winners: PlayerId[]; scores: Score[] };

export const RULE_ERROR_CODES = [
  "unknownPlayer",
  "gameOver",
  "chooseOnlyInChoose",
  "chooseFirst",
  "cannotUnready",
  "alreadyReady",
] as const;
export type RuleErrorCode = (typeof RULE_ERROR_CODES)[number];
export type RuleErrorParams = {
  round?: number;
  choice?: Choice;
};
export type Refusal = { refused: string; code: RuleErrorCode; params?: RuleErrorParams };
export type Step = { state: State; events: GameEvent[] };

export type PublicPlayer = {
  id: PlayerId;
  name: string;
  score: number;
  ready: boolean;
  /** Exposed only when `phase.at === "over"`. */
  secretBonus?: number;
};

export type PrivatePlayer = {
  id: PlayerId;
  name: string;
  score: number;
  secretBonus: number;
  choice?: Choice;
  ready: boolean;
};

export type PublicPhase = Phase;

type SharedView = {
  config: GameConfig;
  round: number;
  phase: PublicPhase;
  players: PublicPlayer[];
};

export type ScreenView = SharedView & { viewer: "screen" };
export type PlayerView = SharedView & { viewer: PlayerId; me: PrivatePlayer };
export type GameView = ScreenView | PlayerView;
