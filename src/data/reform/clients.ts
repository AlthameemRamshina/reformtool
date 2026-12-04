/**
 * Reform Media's clients and what each is owed every month, from the "Client-wise Monthly
 * Deliverables" document Marketlube shared on 3 December 2026.
 *
 * Real: the client's name as the document writes it, whether the document calls the work a
 * retainer or personal branding, the services listed, and each deliverable with its count.
 *
 * Where the document gives a range ("5–8 videos, depending on the strategy") the plan holds
 * the lower number, which is the part that is promised, and the line's name keeps the
 * range. "Special-day" posters and creatives have no count in the document: they are not a
 * line, and are added as extras when they come up.
 *
 * Not in the document, so not made up here: the fee, the contact person, the city, the
 * industry, who manages the account, when the work began and when it renews. The retainer
 * record the plan needs starts on the first of this month, runs a year and has no fee.
 * Nobody is put on any line, and nothing has a date inside the month: each deliverable is
 * due by the month's last working day.
 */
import type { BoardKey } from '../seed/config';

export interface PlanLineSpec {
  key: string;
  /** The line's name in the plan. */
  name: string;
  /** What one unit is called on a card. */
  type: string;
  board: BoardKey;
  count: number;
  /** The document's own words, where the plan had to choose. */
  description?: string;
  platforms?: string[];
}

export interface ClientSpec {
  key: string;
  name: string;
  /** What the retainer record is called: the document's own label for the engagement. */
  engagement: string;
  services: string[];
  lines: PlanLineSpec[];
  /** Said on the plan, for what the document promises without a count. */
  note?: string;
}

const video = (key: string, name: string, type: string, count: number, description?: string): PlanLineSpec => ({ key, name, type, board: 'video', count, description });
const poster = (key: string, name: string, type: string, count: number, description?: string): PlanLineSpec => ({ key, name, type, board: 'posters', count, description });
const post = (key: string, name: string, type: string, count: number, platform: string, description?: string): PlanLineSpec => ({ key, name, type, board: 'social', count, description, platforms: [platform] });

const SMM = 'Social media marketing';
const PM = 'Performance marketing';

export const CLIENTS: ClientSpec[] = [
  {
    key: 'frontline_academy',
    name: 'Frontline Academy',
    engagement: 'Retainer',
    services: [SMM, PM, 'SEO', 'LinkedIn'],
    lines: [
      video('pm_videos', 'PM videos (5 to 8)', 'PM video', 5, '5–8 performance marketing videos, depending on the strategy. The plan holds the 5.'),
      video('creative_videos', 'Creative videos (social)', 'Creative video', 2, 'For social media, including special-day content.'),
      video('informative_videos', 'Informative videos (social)', 'Informative video', 2),
      video('ai_videos', 'AI videos (social)', 'AI video', 2),
      video('testimonials', 'Testimonials (PM)', 'Testimonial', 4),
      poster('pm_posts', 'PM posts (10 to 12)', 'PM post', 10, '10–12 performance marketing posts. The plan holds the 10.'),
    ],
    note: 'Special-day posters come on top of the PM posts, as extras.',
  },
  {
    key: 'frontline_gs',
    name: 'Frontline Global Studies',
    engagement: 'Retainer',
    services: [SMM, PM],
    lines: [video('creative_videos', 'Creative videos', 'Creative video', 2), video('presentation_videos', 'Presentation videos', 'Presentation video', 2), poster('posters', 'Posters', 'Poster', 6)],
    note: 'The 6 posters do not include special-day creatives, which are extras.',
  },
  {
    key: 'frontline_ai',
    name: 'Frontline AI',
    engagement: 'Retainer',
    services: [SMM, PM],
    lines: [video('faculty_videos', 'Faculty videos', 'Faculty video', 4), poster('posters', 'Posters', 'Poster', 6)],
    note: 'The 6 posters do not include special-day creatives, which are extras.',
  },
  {
    key: 'volker_motors',
    name: 'Volker Motors',
    engagement: 'Retainer',
    services: [SMM, PM, 'SEO', 'LinkedIn'],
    lines: [
      video('concept_videos', 'Concept videos', 'Concept video', 2),
      video('ai_videos', 'AI videos', 'AI video', 2),
      video('presentation_videos', 'Presentation videos', 'Presentation video', 5),
      poster('performance_creatives', 'Performance creatives', 'Performance creative', 5),
    ],
    note: 'Special-day creatives come on top of the 5 performance creatives, as extras.',
  },
  {
    key: 'gokite',
    name: 'Gokite',
    engagement: 'Personal branding',
    services: ['Personal branding'],
    lines: [video('videos', 'Videos', 'Video', 6), poster('thumbnails', 'Thumbnail designs', 'Thumbnail', 6), post('linkedin', 'LinkedIn posts', 'LinkedIn post', 12, 'LI')],
  },
  {
    key: 'kenza',
    name: 'Kenza',
    engagement: 'Personal branding',
    services: ['Personal branding'],
    lines: [post('linkedin', 'LinkedIn posts', 'LinkedIn post', 10, 'LI'), post('facebook', 'Facebook posts (6 to 10)', 'Facebook post', 6, 'FB', '6–10 Facebook posts. The plan holds the 6.')],
  },
  {
    key: 'captain_window',
    name: 'Captain window',
    engagement: 'Retainer',
    services: [PM],
    lines: [poster('posters', 'Posters', 'Poster', 10), video('videos', 'Videos', 'Video', 18)],
  },
  {
    key: 'drillshore',
    name: 'Drillshore',
    engagement: 'Monthly deliverables',
    services: [PM],
    lines: [poster('posters', 'Posters', 'Poster', 5), video('videos', 'Videos', 'Video', 10)],
  },
  {
    key: 'kanta',
    name: 'Kanta',
    engagement: 'Monthly deliverables',
    services: [SMM, PM, 'Branding', 'Website', 'LinkedIn'],
    lines: [poster('posters', 'Posters', 'Poster', 10), video('videos', 'Videos', 'Video', 2), post('linkedin', 'LinkedIn posts (6 to 10)', 'LinkedIn post', 6, 'LI', '6–10 LinkedIn posts. The plan holds the 6.')],
  },
];

/** Every service the document names, in the order it first appears, and the board its work sits on. */
export const SERVICES: Array<{ name: string; board: BoardKey }> = [
  { name: SMM, board: 'social' },
  { name: PM, board: 'web' },
  { name: 'SEO', board: 'web' },
  { name: 'LinkedIn', board: 'social' },
  { name: 'Personal branding', board: 'strategy' },
  { name: 'Branding', board: 'design' },
  { name: 'Website', board: 'web' },
];

/** Minutes one unit is planned at, by board. Planning figures, not Reform's: a video 180, a poster 90, a post 30. Each plan line can be changed. */
export const ESTIMATE_MIN: Partial<Record<BoardKey, number>> = { video: 180, posters: 90, social: 30 };
export const ICON: Partial<Record<BoardKey, string>> = { video: 'video', posters: 'image', social: 'send' };
