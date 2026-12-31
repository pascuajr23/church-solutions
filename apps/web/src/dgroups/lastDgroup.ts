import { shortDate } from '../lib';

export const lastDgroup = (at: string | null | undefined) =>
  at ? `Has not been to a D-group since ${shortDate(at)}` : 'Has not been to a D-group yet';
