export type TableEffect = {
  effect: "Read" | "Insert" | "Update";
  tables: string;
  detail: string;
};

export type WalkthroughAction = {
  title: string;
  detail: string;
  effects: TableEffect[];
};

export type WalkthroughFlow = {
  id: string;
  title: string;
  summary: string;
  endsAs: string;
  assumptions: string[];
  actions: WalkthroughAction[];
};

export const sendUsaToKenya: WalkthroughFlow = {
  id: "send-usa-kenya",
  title: "Send money at the counter, USA to Kenya",
  summary:
    "An operator at a United States branch sends for a customer who is already on file. The receiver is a new person in a listed Kenyan city. The amount is inside the sender limits, and the payout provider accepts the instruction.",
  endsAs:
    "The transfer stays PAYOUT_PENDING with provider resolution SUBMITTED. One OPEN hold reserves the amount due, which is the principal plus the fee. Prepaid and credit do not move, and no journal is posted. Collection in Kenya is a later flow.",
  assumptions: [
    "The sender's current mobile matches a customer in this main agent.",
    "The receiver is new, is a different person, and the Kenyan city is in the city catalog.",
    "The branch still has room for the amount due, and a fee quote and a published send receipt exist.",
    "The amount is inside the sender's single and monthly limits, so no compliance case is opened.",
  ],
  actions: [
    {
      title: "Open Send money",
      detail: "The desk loads the outlet, how much this branch can still send, the purpose list, and the country list. Nothing is stored. The form stays closed when available to send is zero.",
      effects: [
        {
          effect: "Read",
          tables: "memberships, sub_agents, currencies",
          detail: "The operator's branch country and the enabled sending currency.",
        },
        {
          effect: "Read",
          tables: "funding_facilities, journal_lines, funding_holds, sub_agent_limits, operator_limits",
          detail: "Available to send. These figures are computed. This step does not change them.",
        },
        {
          effect: "Read",
          tables: "transfer_purposes, country_catalog",
          detail: "Active purposes and the country list, including Kenya.",
        },
      ],
    },
    {
      title: "Search the sender by mobile",
      detail: "The operator enters the customer's current mobile. A match is the current holder of that number. It is not proof of identity.",
      effects: [
        {
          effect: "Read",
          tables: "customer_mobile_assignments, customers",
          detail: "The open assignment for that number, and the customer name in this main agent.",
        },
        {
          effect: "Insert",
          tables: "operator_customer_access",
          detail: "One row so this operator may serve that sender. A second search does not insert another row.",
        },
      ],
    },
    {
      title: "List receivers this operator already sent",
      detail: "After the sender is chosen, the desk lists receivers from transfers this operator personally sent for that sender. Another operator's receivers are not listed.",
      effects: [
        {
          effect: "Read",
          tables: "remittances, remittance_agent_participations, customers, customer_mobile_assignments",
          detail: "SEND participation for this operator and this sender, then each receiver's name and current mobile.",
        },
      ],
    },
    {
      title: "Choose Kenya and a city",
      detail: "The operator picks the payout country and a city listed for that country. The choice stays on the screen until the draft is stored.",
      effects: [
        {
          effect: "Read",
          tables: "country_catalog, city_catalog",
          detail: "Kenya must be listed, and the city must be listed for KE.",
        },
      ],
    },
    {
      title: "Price the fee",
      detail: "Entering the principal asks the server for a quote. The desk uses the outlet country, Kenya, and the principal. A missing rate is not a fee of zero, and Send stays closed until the quote is current.",
      effects: [
        {
          effect: "Read",
          tables: "memberships, sub_agents, fee_default_versions, fee_corridor_versions, fee_promotions, fee_agent_grants, commission_plan_versions",
          detail: "The published fee for this corridor and the published commission plan.",
        },
        {
          effect: "Insert",
          tables: "transfer_quotes",
          detail: "One quote with the principal, fee, total, rate, rule versions, commission shares, and an expiry.",
        },
      ],
    },
    {
      title: "Check the sender limit",
      detail: "Send compares the principal, not the principal plus the fee, with the sender's residence rules. This check only reads. A block stops the visit before a transfer row exists.",
      effects: [
        {
          effect: "Read",
          tables: "customers, main_agents, sending_rule_versions, customer_sending_limits, sender_usage_months, sender_usage_entries",
          detail: "Published limits for the sender's residence, and the principal already reserved this calendar month.",
        },
      ],
    },
    {
      title: "Register the new receiver",
      detail: "The name form is used because this mobile is not already a customer. Country, city, and mobile are entered. Employment is not asked. Sending registers the person in the same visit.",
      effects: [
        {
          effect: "Read",
          tables: "customer_form_versions, customer_mobile_assignments, customers",
          detail: "The published form, whether the mobile is free, and whether the name might match someone already stored.",
        },
        {
          effect: "Insert",
          tables: "customer_intake_sessions",
          detail: "One intake for a receiver, with residence country KE and the chosen city.",
        },
        {
          effect: "Update",
          tables: "customer_intake_sessions",
          detail: "Names and mobile are saved, the intake is submitted, then it is marked approved and linked to the new customer.",
        },
        {
          effect: "Insert",
          tables: "customers, customer_mobile_assignments, audit_events",
          detail: "A new customer in the same main agent, the active mobile when that number is free, and one intake_approve audit row. No document file is stored.",
        },
      ],
    },
    {
      title: "Store the draft",
      detail: "The transfer is created as DRAFT. Names and amounts are copied onto it. No operator participation and no hold exist yet.",
      effects: [
        {
          effect: "Read",
          tables: "customers, country_catalog, city_catalog, currencies, idempotency_requests",
          detail: "Both customers must belong to the same main agent. Kenya and the city must still be listed. The idempotency key must be new.",
        },
        {
          effect: "Insert",
          tables: "remittances, idempotency_requests, audit_events",
          detail: "One DRAFT row with the principal, fee, amount due, currency, and the names. One idempotency row and one transfer_draft audit row.",
        },
        {
          effect: "Update",
          tables: "remittances",
          detail: "Destination country KE and the city are written onto that draft.",
        },
      ],
    },
    {
      title: "Attach the accepted quote",
      detail: "The quote used on the screen is tied to this transfer. The fee and the commission split stay as they were quoted.",
      effects: [
        {
          effect: "Read",
          tables: "transfer_quotes",
          detail: "The quote must belong to this operator, match the principal and Kenya, and still be unexpired.",
        },
        {
          effect: "Update",
          tables: "transfer_quotes",
          detail: "The quote stores this remittance id so it cannot be used for another transfer.",
        },
        {
          effect: "Insert",
          tables: "transfer_commission_lines",
          detail: "Four EXPECTED rows: platform, sending main agent, sending branch, and paying agent. The paying share stays expected until a confirmed payout.",
        },
      ],
    },
    {
      title: "Record the purpose",
      detail: "The purpose chosen on the screen is stored on the draft. A missing purpose cancels this draft.",
      effects: [
        {
          effect: "Read",
          tables: "transfer_purposes, remittances",
          detail: "The purpose must be active, and the row must still be this operator's DRAFT.",
        },
        {
          effect: "Update",
          tables: "remittances",
          detail: "Purpose code, label, and explanation when the purpose requires one.",
        },
        {
          effect: "Insert",
          tables: "audit_events",
          detail: "One transfer_purpose_record row.",
        },
      ],
    },
    {
      title: "Mark the draft reviewed",
      detail: "Review records that this operator, still serving the sender, accepted the draft. It does not reserve money and does not add participation.",
      effects: [
        {
          effect: "Read",
          tables: "remittances, operator_customer_access",
          detail: "The draft is this operator's, it has no hold, and the operator may still serve the sender.",
        },
        {
          effect: "Update",
          tables: "remittances",
          detail: "reviewed_at is set. Status stays DRAFT.",
        },
      ],
    },
    {
      title: "Reserve the amount due",
      detail: "Commit freezes the names, stores the send receipt, and reserves the amount due. The branch limit and the main agent's remaining funding must both cover principal plus fee. The reserve does not create money.",
      effects: [
        {
          effect: "Read",
          tables: "receipt_issuer_versions, customers, funding_facilities, journal_lines, funding_holds, sub_agent_limits, operator_limits, memberships",
          detail: "A published send receipt for this outlet, the current names, and room in main-agent funding, the branch share, and the operator cap when one is set.",
        },
        {
          effect: "Insert",
          tables: "transfer_receipt_issues",
          detail: "One SEND receipt snapshot. A later change to the agent name does not rewrite it.",
        },
        {
          effect: "Update",
          tables: "remittances",
          detail: "Sender and receiver names are refreshed once from the customer rows, then frozen.",
        },
        {
          effect: "Insert",
          tables: "funding_holds, remittance_agent_participations, idempotency_requests, audit_events",
          detail: "One OPEN hold for the amount due, one SEND participation for this operator, one idempotency row, and one reserve_funding audit row. No journal line is written.",
        },
      ],
    },
    {
      title: "Submit the payout instruction",
      detail: "The limit is measured again and the principal is reserved for this sender's calendar month. One payout instruction is queued. The hold stays open.",
      effects: [
        {
          effect: "Read",
          tables: "remittances, funding_holds, sending_rule_versions, customer_sending_limits, sender_usage_months, sender_usage_entries",
          detail: "The hold is still OPEN for this operator, and the principal is still inside the sender limits.",
        },
        {
          effect: "Insert",
          tables: "sender_usage_months",
          detail: "One month row for this sender when this calendar month does not have one yet.",
        },
        {
          effect: "Insert",
          tables: "sender_limit_evaluations, sender_usage_entries",
          detail: "The limit decision, and one RESERVED usage row for the principal.",
        },
        {
          effect: "Insert",
          tables: "outbox_events",
          detail: "One payout.submit row, status PENDING, with the provider key, amount due, currency, and transfer reference.",
        },
        {
          effect: "Update",
          tables: "remittances",
          detail: "Status becomes PAYOUT_PENDING, provider resolution SUBMITTED, and the provider key is stored.",
        },
        {
          effect: "Insert",
          tables: "idempotency_requests, audit_events",
          detail: "One idempotency row and one transfer_submit audit row.",
        },
      ],
    },
    {
      title: "Hand the instruction to the payout provider",
      detail: "Dispatch sends the pending outbox row once. An accepted attempt waits for payout. It does not capture the hold and does not pay the receiver.",
      effects: [
        {
          effect: "Update",
          tables: "outbox_events",
          detail: "The payout.submit row moves from PENDING to PUBLISHED.",
        },
        {
          effect: "Read",
          tables: "remittances",
          detail: "An accepted attempt leaves status PAYOUT_PENDING and provider resolution SUBMITTED. No second instruction is created.",
        },
      ],
    },
    {
      title: "Show the sender receipt",
      detail: "The screen reads the snapshot stored at commit. Print and PDF use that same snapshot.",
      effects: [
        {
          effect: "Read",
          tables: "transfer_receipt_issues",
          detail: "The SEND snapshot for this transfer. Nothing new is written.",
        },
      ],
    },
  ],
};

export const walkthroughFlows: WalkthroughFlow[] = [sendUsaToKenya];
