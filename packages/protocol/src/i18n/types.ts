import type { BotKind, Choice } from "@game/rules";
import type { ErrorCode, ErrorParams } from "../errors.ts";

export const LANGS = ["en", "fr"] as const;
export type Lang = (typeof LANGS)[number];
export type ErrorFormatter = (params: ErrorParams) => string;

export type Messages = {
  appName: string;
  screenTitle: string;
  phoneTitle: string;
  langToggleLabel: string;
  langNames: Record<Lang, string>;
  soundLabel: string;
  phases: {
    lobby: string;
    discuss: string;
    choose: string;
    over: string;
  };
  choices: Record<Choice, { label: string; hint: string }>;
  link: {
    connecting: string;
    reconnecting: string;
    closed: string;
    screenReconnecting: string;
    reconnect: string;
    paused: string;
    pausedAt: (time: string) => string;
    frozen: string;
  };
  common: {
    room: (code: string) => string;
    playersCount: (count: number, max: number) => string;
    needPlayers: (min: number, max: number) => string;
    youSuffix: string;
    bot: string;
    botKind: (kind: BotKind) => string;
    connected: string;
    offline: string;
    inactive: string;
    ready: string;
    waiting: string;
    dismiss: string;
    score: (value: number) => string;
    roundOf: (round: number, total: number) => string;
    round: (round: number) => string;
    secretBonus: (value: number) => string;
    total: string;
    winners: (names: string) => string;
  };
  phone: {
    goingToSeat: string;
    leave: string;
    join: {
      codeLabel: string;
      codePlaceholder: string;
      nameLabel: string;
      submit: string;
    };
    lobby: {
      waitStart: string;
    };
    discuss: {
      heading: string;
      hint: string;
      whisperTo: string;
      whisperPlaceholder: string;
      sendWhisper: string;
      inboxTitle: (count: number) => string;
      inboxEmpty: string;
      hide: string;
      readyBtn: string;
      unreadyBtn: string;
    };
    choose: {
      heading: string;
      hint: string;
      selected: (label: string) => string;
      vaultTitle: string;
      vaultBody: (bonus: number) => string;
      readyBtn: string;
      unreadyBtn: string;
    };
    roll: {
      rollDie: string;
      waitingFor: (names: string) => string;
      watchScreen: string;
      revealTitle: (round: number) => string;
      scoredTitle: (names: string) => string;
      bonusTitle: (bonus: number) => string;
      roundTitle: (round: number) => string;
      overTitle: (names: string) => string;
    };
    over: {
      youWon: string;
      gameOver: string;
      playAgain: string;
      returnLobby: string;
    };
  };
  screen: {
    scanOrEnter: string;
    qrAria: (url: string) => string;
    loopbackHint: string;
    startGame: string;
    addBot: (kind: BotKind) => string;
    remove: string;
    removeAria: (name: string) => string;
    rulesTitle: string;
    roundsLabel: string;
    turnSecondsLabel: string;
    untimed: string;
    seconds: (value: number) => string;
    pause: string;
    resume: string;
    logTitle: string;
    logAria: string;
    finalScores: string;
    colPlayer: string;
    colScore: string;
    colBonus: string;
    colTotal: string;
    playAgain: string;
    returnLobby: string;
    clashBadge: string;
    waitingRoll: string;
    events: {
      round: (round: number) => string;
      revealEntry: (name: string, choice: string, base: number, die: number, total: number, clashed: boolean) => string;
      scored: (winners: string) => string;
      over: (winners: string) => string;
    };
  };
  errors: Record<ErrorCode, string | ErrorFormatter>;
};
