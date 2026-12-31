import { queryClient } from '../api';

/** After a refusal the slots on screen are out of date. */
export const refresh = () => void queryClient.invalidateQueries({ queryKey: ['myVolunteering'] });
