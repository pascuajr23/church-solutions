import type { GlcClass } from '@church/api-contract';

/** The minimum counts against every session of the class, so nobody is finished halfway. */
export function progressOf(
  { sessions, minAttendance, requirements }: Pick<GlcClass, 'sessions' | 'minAttendance' | 'requirements'>,
  student: Pick<GlcClass['students'][number], 'attendeeId' | 'requirementsDone'>,
) {
  const attended = sessions.filter((s) => s.attendeeIds.includes(student.attendeeId)).length;
  const percent = sessions.length ? Math.floor((attended / sessions.length) * 100) : 0;
  const missing = requirements.filter((r) => !student.requirementsDone.includes(r));
  return { attended, percent, missing, ready: percent >= minAttendance && !missing.length };
}
