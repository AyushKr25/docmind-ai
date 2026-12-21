import type { Source } from './core.ts'
export const samples: Source[] = [
  {
    id: 'brief',
    name: 'Product brief.pdf',
    size: 0,
    sample: true,
    pages: [
      {
        page: 1,
        text: 'Atlas is a shared planning tool for small design teams. Its goal is to turn scattered feedback into clear next steps. The first release includes a shared inbox, searchable notes, and project timelines. The primary audience is product designers and team leads at studios with 5 to 25 people.',
      },
      {
        page: 2,
        text: 'The private beta opens on May 6 for 40 teams. The public launch is scheduled for June 18. The team will measure success by reaching 1,000 active workspaces and 65% weekly retention in the first 90 days. The launch budget is $24,000, split evenly between events and content.',
      },
    ],
  },
  {
    id: 'research',
    name: 'User research.docx',
    size: 0,
    sample: true,
    pages: [
      {
        page: 1,
        text: 'The research team interviewed 18 designers from six studios. Users requested faster search, offline access, and a way to group feedback by project. Fourteen participants said they lose track of decisions across chat and email. Twelve wanted to share a read-only timeline with clients. Researchers recommend prioritizing search and timeline sharing before offline mode.',
      },
    ],
  },
  {
    id: 'notes',
    name: 'Meeting notes.txt',
    size: 0,
    sample: true,
    pages: [
      {
        page: 1,
        text: 'The Atlas team agreed to keep the June 18 launch date. Maya will finish the onboarding guide by April 24. Leo will invite the 40 beta teams by May 3. Priya will review accessibility by May 20. The remaining launch risks are slow search on mobile and delays in finalizing the privacy review. The team will meet again on May 22 to review the beta feedback.',
      },
    ],
  },
]
