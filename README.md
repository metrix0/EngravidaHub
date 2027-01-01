# Engravida Hub

Engravida Hub is a Next.js and Supabase CRM for clinic operations. It brings WhatsApp and Instagram messages, lead follow-up, appointment scheduling, and conversation analytics into one workspace.

**João Almeida’s contribution.** I built the shared inbox with routing and handoffs, automated follow-up through Blip, integrated CliniSYS scheduling, and built AI tools that turn conversations into booking and service metrics.

[Inbox](app/inbox) · [Scheduling integration](lib/schedules/cliniSysSchedulesIntoSupabaseAndAds.ts) · [Batch conversation analysis](lib/ai/bedrockBatchAnalysis.ts)

## From a message to an appointment

1. In this fictional example, a prospective patient asks for a Tuesday appointment over WhatsApp. An attendant picks up the conversation in the shared inbox and can hand it off to a colleague.
2. The scheduling view uses availability refreshed from CliniSYS. The booking sync brings appointments into the Hub so the attendant can follow their status.
3. Conversation analytics can show where inquiries turn into bookings and where follow-up stalls.

## Technical overview

- **Inbox and follow-up** use Blip and messaging integrations to support routing, handoffs, and follow-up.
- **Scheduling** imports and reconciles CliniSYS records using BigQuery and Supabase.
- **Analytics** uses OpenAI and Amazon Bedrock for conversation analysis. Booking and attendance events can feed Meta and Google Ads reporting.
- **Interface** uses Next.js, TypeScript, Tailwind CSS, and Recharts. Shared components are in [`components/ui`](components/ui), and app types are in [`types`](types).

## Development references

- `npm run ui` regenerates the component showcase at `/dev/ui`.
- `npm run headers` updates source file headers.

<!-- Deployment trigger: 2026-12-22 -->
