import type { ReactNode } from 'react';
import { NavLink, Navigate, useParams } from 'react-router';
import { Headline } from './ui';

export interface Section {
  key: string;
  label: string;
  content: ReactNode;
}
/** Settings with a list of sections beside them, or above them on a small screen. */
export function Sections({
  title,
  base,
  above,
  sections,
}: {
  title: string;
  base: string;
  above?: ReactNode;
  sections: Section[];
}) {
  const { tab } = useParams();
  const open = sections.find((s) => s.key === tab);
  if (!sections.length) return <p>You do not have access to these settings.</p>;
  if (!open) return <Navigate to={`${base}/${sections[0]!.key}`} replace />;
  return (
    <>
      <div className="title-row">
        <Headline>{title}</Headline>
        {above}
      </div>
      <div className={sections.length > 1 ? 'sections' : undefined}>
        {sections.length > 1 && (
          <nav aria-label={title}>
            {sections.map((s) => (
              <NavLink key={s.key} to={`${base}/${s.key}`}>
                {s.label}
              </NavLink>
            ))}
          </nav>
        )}
        <div className="section-body">{open.content}</div>
      </div>
    </>
  );
}
