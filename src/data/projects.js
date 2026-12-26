/**
 * Editable list of Selected Works shown in the horizontal carousel.
 *
 * To add a 3rd project later, append another object with the same shape:
 * {
 *   id: 'your-project',
 *   title: 'Project Name',
 *   year: '2026',
 *   video: '/assets/aistudio/your-video.mp4',
 *   url: 'https://your-live-url.com',
 * }
 *
 * @typedef {{
 *   id: string;
 *   title: string;
 *   year: string;
 *   video: string;
 *   url: string;
 * }} ProjectItem
 */

/** @type {ProjectItem[]} */
export const PROJECTS = [
  {
    id: 'mycelia',
    title: 'Mycelia',
    year: '2026',
    video: '/assets/aistudio/mycelia-reel_87083634.mp4',
    url: 'https://mycelia-9bx4bhykn-chaudharikavya761-3602.vercel.app/',
  },
  {
    id: 'gharchalo',
    title: 'GharChalo',
    year: '2026',
    video: '/assets/aistudio/project-showcase_201ba428.mp4',
    url: '#',
  },
];
