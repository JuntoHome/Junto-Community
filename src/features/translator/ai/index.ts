/**
 * What the Translator's UI may use from `ai/` (PHASE2-CODE-GUIDE.md, section 2): types and pure
 * helpers only. Never export `client.ts` (server only) or the route's handler from here.
 */
export {
  buildChatRequest,
  withheldNote,
  canSend,
  changesAnnouncement,
  CHAT_TEXT,
  type ChatAction,
  type ChatItem,
  type ChatMode,
  type ChatOutcome,
  chatReducer,
  type ChatState,
  characterCount,
  COUNTER_FROM,
  currentBriefFor,
  GREETING,
  initialChatState,
  interpretAiResult,
  aiTurnedOff,
  fallbackBrief,
  firstUserMessage,
  isAddedNote,
  shouldSwitchToForm,
  latestAnnouncement,
  limitReached,
  PROPOSAL_TEXT,
  REVISE_TEXT,
  settleRevision,
} from "./chat-session";
export {
  asksQuestion,
  chatSuggestions,
  isPicked,
  pickOption,
  sizeRanges,
  type SuggestedOption,
  type Suggestions,
  suggestionsFor,
  TOPIC_TEXT,
  type TopicProgress,
  topicProgress,
} from "./chat-topics";
export { APP_LABELS } from "./app-labels";
export { buildGreeting, GREETING_TEXT } from "./greeting";
export { type BriefChange, chipMarks, type ChipMark, DIFF_TEXT, diffBriefs } from "./diff-brief";
export { EXPLAIN_TEXT, explainChange, type ExplainInput } from "./explain-change";
export { type ChosenContact, INTRO_TEXT, type IntroFields, MAX_INTRO_NOTE_CHARS, pickIntroFields, type PickedIntro } from "./intro";
export {
  buildIntroRequest,
  type IntroAction,
  type IntroDraft,
  initialIntroState,
  INTRO_PANEL_TEXT,
  type IntroRequestInfo,
  type IntroSessionState,
  interpretIntroResult,
  introReducer,
  placeholderCount,
} from "./intro-session";
export { PROMPT_VERSION } from "./instructions";
export { MAX_MESSAGES, MAX_USER_MESSAGE_CHARS } from "./request-schema";
export { buildFileSummary } from "./summary";
export type { AiRequest, AiResponse, ChatMessage, FileSummary } from "./types";
export { AI_SESSION_LIMIT, canUseAi, limitNotice, remaining, SESSION_LIMIT_TEXT } from "./session-limit";
export { type FailureActions, failureActions, failureMessage, FALLBACK_TEXT, LOGIN_PATH } from "./fallback";
export { AI_ROUTE, type AiFailureKind, countsAsAiFailure, failingFetch, type FetchFn, postAi, type PostAiResult } from "./post-ai";
