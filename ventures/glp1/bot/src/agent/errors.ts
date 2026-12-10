/**
 * What the page says when the model call fails, by the groups the page runtime defines for its
 * error codes. The page never retries by itself: "retry" only means the person is offered a
 * "Try again" button.
 */

export type FailureKind =
  /** The person pressed Stop. Nothing to say. */
  | 'stopped'
  /** A bug in this page; nothing was sent. */
  | 'page'
  /** The model cannot be used in this view at all: the chat falls back to the "unavailable" state. */
  | 'unavailable'
  /** Something the person can try again, now or later. */
  | 'retry';

export interface FailureCopy {
  kind: FailureKind;
  text: string;
}

const NOTHING_SAVED = 'Nothing was saved.';

export function failureCopy(code: string, reason?: string): FailureCopy {
  switch (code) {
    case 'cancelled':
      return { kind: 'stopped', text: 'Stopped. Nothing was saved.' };
    case 'prompt_too_large':
      return { kind: 'page', text: `That message is too long to send. Try a shorter one. ${NOTHING_SAVED}` };
    case 'invalid_request':
    case 'transform_error':
    case 'queue_overflow':
      return { kind: 'page', text: `Something went wrong inside this page, so your message did not reach the model. ${NOTHING_SAVED}` };
    case 'not_granted':
      return { kind: 'unavailable', text: 'This page was not allowed to use the model, so it cannot reply here. Reload the page to be asked again, or use demo mode.' };
    case 'sampling_disabled':
      return { kind: 'unavailable', text: 'The model is not available for this account, so the page cannot reply here. Demo mode still works.' };
    case 'not_declared':
    case 'capability_disabled':
    case 'capability_removed':
    case 'images_unavailable':
    case 'tools_unavailable':
      return { kind: 'unavailable', text: 'The model cannot be used in this view, so the page cannot reply here. Demo mode still works.' };
    case 'rate_limited':
      return reason === 'usage_limit'
        ? { kind: 'retry', text: `You have reached your usage limit for the model for now. Try again later. ${NOTHING_SAVED}` }
        : { kind: 'retry', text: `Too many requests right now. Wait a little, then try again. ${NOTHING_SAVED}` };
    case 'session_expired':
      return { kind: 'retry', text: `You have been signed out. Sign in again, then try again. ${NOTHING_SAVED}` };
    case 'refused':
      return { kind: 'retry', text: `The model declined to answer that message. ${NOTHING_SAVED} Try saying it another way.` };
    case 'empty_completion':
      return { kind: 'retry', text: `No reply came back. ${NOTHING_SAVED} Try again, or say it more simply.` };
    case 'invalid_json':
    case 'unreadable':
      return { kind: 'retry', text: `The reply could not be read, so it is not shown. ${NOTHING_SAVED} Try again.` };
    case 'image_rejected':
    case 'upstream_error':
    default:
      // An unknown code is treated as a passing fault, as the runtime asks.
      return { kind: 'retry', text: `The connection to the model failed. ${NOTHING_SAVED} Try again.` };
  }
}
