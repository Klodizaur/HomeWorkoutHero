/** The user guide, linked from the header and from Settings → About. */
export const GUIDE_URL = 'https://bigdeckit.gitbook.io/homeworkouthero';
/** The Polish guide, a site of its own. */
export const GUIDE_URL_PL = 'https://bigdeckit.gitbook.io/homeworkouthero-pl';

/** The guide in the app's language: Polish gets the Polish guide, everyone else the English one. */
export const guideUrl = (language: string | undefined) =>
  language?.toLowerCase().startsWith('pl') ? GUIDE_URL_PL : GUIDE_URL;

/** Where people write for help. */
export const SUPPORT_EMAIL = 'support@homeworkouthero.com';
