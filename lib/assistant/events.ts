/** What the assistant's API streams to the chat window, one JSON object a line. */

export type EstimateDirection = "australia_to_iran" | "iran_to_australia";

/** One worked-out transfer, as numbers: the window writes them in the visitor's language. */
export type TransferEstimate = {
  direction: EstimateDirection;
  /** What the customer pays, in the currency they pay in. */
  pays: number;
  /** What the recipient gets, in the other currency. */
  gets: number;
  feeAud: number;
  /** Toman for one Australian dollar. */
  rate: number;
  /** The amount the dashboard's request form asks for. */
  amountAud: number;
  /** False when this route is paused or the amount is outside its limits: no request button then. */
  requestable: boolean;
};

export type AssistantEvent =
  | { type: "text"; text: string }
  | { type: "estimate"; estimate: TransferEstimate }
  /** `next` holds questions the visitor may want to ask after this answer. */
  | { type: "done"; next?: string[] }
  | { type: "refusal" }
  | { type: "error"; code: "busy" | "failed" | "unavailable" };
