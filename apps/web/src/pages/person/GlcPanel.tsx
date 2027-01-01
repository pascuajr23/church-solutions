import type { AttendeeDetail, GlcCourse } from '@church/api-contract';
import { useAction, useApi } from '../../api';
import { ErrorBanner } from '../../components/ui';
import { GlcRecords } from '../../glc/GlcRecords';
import { useCan } from '../../session';

export const GlcPanel = ({ person }: { person: AttendeeDetail }) => (
  <section className="panel">
    <h2>GLC courses</h2>
    {person.glc.length ? (
      <GlcRecords records={person.glc} home={person.branchName} />
    ) : (
      <p className="hint">
        {person.firstName} has not taken a GLC class yet. Students are added on the class itself, under
        Events.
      </p>
    )}
    {useCan()('glc.manage') && !person.otherSatellite && <Earlier person={person} />}
  </section>
);

/** Courses finished before the app, so their record is complete. */
function Earlier({ person }: { person: AttendeeDetail }) {
  const courses = useApi<GlcCourse[]>('listGlcCourses').data ?? [];
  const save = useAction('recordGlc');
  const earlier = person.glc.filter((r) => r.className.endsWith('finished before the app'));
  return (
    <>
      <h3>Finished before the app</h3>
      {earlier.map((r) => {
        const course = courses.find((c) => c.name === r.courseName);
        return (
          course && (
            <p key={r.classId}>
              {r.courseName}{' '}
              <button
                className="link"
                disabled={save.isPending}
                onClick={() =>
                  save.mutate({ params: { id: person.id }, body: { courseId: course.id, finished: false } })
                }
              >
                Take back
              </button>
            </p>
          )
        );
      })}
      <form
        className="inline-form"
        onSubmit={(e) => {
          e.preventDefault();
          const form = new FormData(e.currentTarget);
          save.mutate({
            params: { id: person.id },
            body: {
              courseId: String(form.get('courseId')),
              finished: true,
              finishedOn: String(form.get('finishedOn') || '') || null,
            },
          });
        }}
      >
        <label>
          Course
          <select name="courseId" required>
            {courses.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Finished on (if known)
          <input type="date" name="finishedOn" />
        </label>
        <button disabled={save.isPending || !courses.length}>Mark as finished</button>
      </form>
      <ErrorBanner error={save.error} />
    </>
  );
}
