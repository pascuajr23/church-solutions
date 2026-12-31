import type { GlcCourse } from '@church/api-contract';
import { useState } from 'react';
import { useAction, useApi } from '../api';
import { Dialog, Field, Loaded } from '../components/ui';
import { fieldText } from '../lib';

export function GlcCourses() {
  const courses = useApi<GlcCourse[]>('listGlcCourses');
  const [editing, setEditing] = useState<GlcCourse | 'new' | null>(null);
  return (
    <>
      <div className="title-row">
        <div>
          <h2>GLC courses</h2>
          <p>The same for every satellite. Each satellite holds its own classes.</p>
        </div>
        <button className="primary" onClick={() => setEditing('new')}>
          Add course
        </button>
      </div>
      <Loaded of={courses}>
        {(list) => (
          <ul className="cards">
            {list.map((c) => (
              <li key={c.id} className="panel">
                <div className="title-row">
                  <h3>{c.name}</h3>
                  {!c.isActive && <span className="status">Not in use</span>}
                </div>
                {c.description && <p className="prose">{c.description}</p>}
                <p className="hint">Attend at least {c.minAttendance}% of the sessions</p>
                {c.requirements.length > 0 && (
                  <>
                    <p>To finish:</p>
                    <ul className="dots">
                      {c.requirements.map((r) => (
                        <li key={r}>{r}</li>
                      ))}
                    </ul>
                  </>
                )}
                <button aria-label={`Edit ${c.name}`} onClick={() => setEditing(c)}>
                  Edit
                </button>
              </li>
            ))}
          </ul>
        )}
      </Loaded>
      {editing && (
        <EditCourse
          course={editing === 'new' ? undefined : editing}
          last={Math.max(0, ...(courses.data ?? []).map((c) => c.position))}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  );
}

function EditCourse({ course, last, onClose }: { course?: GlcCourse; last: number; onClose: () => void }) {
  const create = useAction('createGlcCourse', onClose);
  const update = useAction('updateGlcCourse', onClose);
  const { error, isPending } = course ? update : create;
  const save = (form: FormData) => {
    const body = {
      name: fieldText(form, 'name'),
      description: fieldText(form, 'description'),
      position: Number(fieldText(form, 'position')),
      minAttendance: Number(fieldText(form, 'minAttendance')),
      requirements: fieldText(form, 'requirements')
        .split('\n')
        .map((r) => r.trim())
        .filter(Boolean),
      isActive: !course || form.get('isActive') === 'on',
    };
    if (course) update.mutate({ params: { id: course.id }, body });
    else create.mutate({ body });
  };
  return (
    <Dialog
      title={course ? `Edit ${course.name}` : 'Add a GLC course'}
      confirm="Save course"
      busy={isPending}
      error={error}
      onClose={onClose}
      onConfirm={save}
    >
      <Field label="Name" name="name" defaultValue={course?.name} required maxLength={120} error={error} />
      <div className="field">
        <label htmlFor="course-description">Description (optional)</label>
        <textarea
          id="course-description"
          name="description"
          rows={3}
          maxLength={2000}
          defaultValue={course?.description ?? ''}
        />
      </div>
      <div className="field">
        <label htmlFor="course-requirements">Books and other requirements, one on each line</label>
        <textarea
          id="course-requirements"
          name="requirements"
          rows={5}
          defaultValue={course?.requirements.join('\n')}
        />
      </div>
      <div className="pair">
        <Field
          label="Minimum attendance (%)"
          name="minAttendance"
          type="number"
          min={0}
          max={100}
          required
          defaultValue={course?.minAttendance ?? 80}
          error={error}
        />
        <Field
          label="Place in the order"
          name="position"
          type="number"
          min={1}
          max={1000}
          required
          defaultValue={course?.position ?? last + 1}
          error={error}
        />
      </div>
      {course && <Field label="In use" name="isActive" type="checkbox" defaultChecked={course.isActive} />}
    </Dialog>
  );
}
