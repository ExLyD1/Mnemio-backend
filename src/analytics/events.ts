// Shared analytics event contract — server-side mirror of the frontend's
// `app/analytics/events.ts` AnalyticsEvent union. Property names are snake_case
// and carry NO PII (users are user.id, decks are deck_id).
//
// Keep this byte-compatible with the FE union by hand until we pick a
// distribution mechanism (private npm pkg vs git submodule). Reconstructed from
// the analytics brief; reconcile against the real FE file when it's shared.

export type BillingPlan = 'monthly' | 'annual';

/**
 * Discriminated union of every event the BACKEND is responsible for. The client
 * fires UI/funnel events separately; these are the ones that can only be emitted
 * reliably server-side (revenue, account creation, cap hits, milestones).
 */
export type AnalyticsEvent =
    | { name: 'account_created'; props: { method: 'email' | 'google' } }
    // H2: the day-1 reminder email went out (variant: cards due vs. nothing studied).
    | {
          name: 'reminder_email_sent';
          props: { campaign: 'd1_reminder'; variant: 'due' | 'new'; due_count: number };
      }
    // A returning user signed in (never fires for a brand-new account).
    | { name: 'login_completed'; props: { method: 'email' | 'google' } }
    | {
          // Fired once, on the active → complete transition.
          name: 'study_session_completed';
          props: {
              study_mode: string;
              deck_id: string;
              cards_count: number;
              correct_count: number;
              duration_sec: number;
              srs_enabled: boolean;
              is_review_run: boolean;
          };
      }
    | { name: 'achievement_unlocked'; props: { achievement_key: string } }
    | {
          name: 'first_value_reached';
          props: { milestone: 'first_deck' | 'first_session' | 'first_review' };
      }
    | {
          name: 'ai_cap_reached';
          props: {
              ai_feature: 'generate_deck' | 'enrich_words' | 'suggestion';
              cap_per_day: number;
          };
      }
    | {
          // A deck's subject was picked by the classifier (import, the
          // classify endpoint, or the backfill script) — not by the user.
          name: 'deck_subject_classified';
          props: {
              source: 'import' | 'classify_endpoint' | 'backfill';
              result: 'ai' | 'rules';
              ms: number;
          };
      }
    | {
          name: 'subscription_started';
          props: { billing_plan: BillingPlan; status: 'trialing' | 'active'; price: number };
      }
    | { name: 'trial_started'; props: { billing_plan: BillingPlan } }
    | { name: 'trial_converted'; props: { billing_plan: BillingPlan; price: number } }
    | { name: 'subscription_renewed'; props: { billing_plan: BillingPlan; price: number } }
    | {
          name: 'subscription_canceled';
          props: { billing_plan: BillingPlan; reason?: string };
      };

export type AnalyticsEventName = AnalyticsEvent['name'];

/** Extract the props type for a given event name. */
export type PropsFor<N extends AnalyticsEventName> = Extract<AnalyticsEvent, { name: N }>['props'];

/**
 * Allowlisted Mixpanel people-profile properties. The backend only sets the
 * props it authoritatively owns (`plan`, `is_ever_paid`, `signup_date`); the
 * rest are set by the client on identify.
 */
export type UserProps = {
    plan: 'free' | 'premium';
    signup_date: string;
    native_language: string;
    learning_language: string;
    daily_goal_tier: string;
    lifetime_decks_created: number;
    current_streak: number;
    is_ever_paid: boolean;
};
