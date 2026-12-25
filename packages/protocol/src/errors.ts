import { RULE_ERROR_CODES, type RuleErrorCode, type RuleErrorParams } from "@game/rules";

export const PROTOCOL_ERROR_CODES = [
  "messageTooLarge",
  "invalidJson",
  "unknownMessageType",
  "invalidObject",
  "invalidList",
  "listTooLong",
  "invalidOption",
  "invalidBoolean",
  "invalidText",
  "invalidDuration",
  "invalidInteger",
  "invalidLength",
  "controlCharacters",
  "invalidCode",
  "invalidValue",
  "unknownChoice",
] as const;

export const SERVER_ERROR_CODES = [
  "gameNotStarted",
  "gameAlreadyStarted",
  "roomFull",
  "nameTaken",
  "joinFirst",
  "screenOnly",
  "playerOnly",
  "waitForReveal",
  "whisperOnlyInDiscuss",
  "chooseOtherPlayer",
  "playerDisconnected",
  "notABot",
  "playerCountRange",
  "scenarioPlayerCount",
  "devError",
  "timerModeMissing",
  "botWhisperOnlyInDiscuss",
  "noBotInGame",
  "roomNotFound",
  "serverFull",
  "devModeDisabled",
  "invalidConfig",
  "serverError",
] as const;

export const ERROR_CODES = [...RULE_ERROR_CODES, ...PROTOCOL_ERROR_CODES, ...SERVER_ERROR_CODES] as const;

export type ProtocolErrorCode = (typeof PROTOCOL_ERROR_CODES)[number];
export type ServerErrorCode = (typeof SERVER_ERROR_CODES)[number];
export type ErrorCode = RuleErrorCode | ProtocolErrorCode | ServerErrorCode;
export type ErrorParams = RuleErrorParams & {
  min?: number;
  max?: number;
  count?: number;
  field?: string;
  options?: string;
  name?: string;
  message?: string;
};
export type CodedError = { reason: string; code: ErrorCode; params?: ErrorParams };
