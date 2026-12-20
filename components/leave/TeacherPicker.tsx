'use client';

import { useEffect, useState } from 'react';
import { fetchTeacherGroups, groupTeachers, type TeacherGroup } from '@/lib/teacherGroups';

type Teacher = { id: string; name: string };

export function useTeacherGroups() {
  const [groups, setGroups] = useState<Record<string, TeacherGroup>>({});
  useEffect(() => {
    fetchTeacherGroups().then(setGroups);
  }, []);
  return groups;
}

/** 代課教師分欄單選 */
export function TeacherColumns({ name, teachers, groups, value, onChange }: { name: string; teachers: Teacher[]; groups: Record<string, TeacherGroup>; value: string; onChange: (id: string) => void }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, minmax(100px, 1fr))', gap: 8, overflowX: 'auto', width: '100%' }}>
      {groupTeachers(teachers, groups).map((g) => (
        <div key={g.group} style={{ border: '1px solid var(--line)', borderRadius: 6, background: 'var(--surface)' }}>
          <div style={{ fontSize: 12, fontWeight: 'bold', padding: '4px 8px', borderBottom: '1px solid var(--line)' }}>
            {g.group}（{g.teachers.length}）
          </div>
          <div style={{ padding: '4px 8px' }}>
            {g.teachers.map((t) => (
              <label key={t.id} style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 4, padding: '2px 0', cursor: 'pointer' }}>
                <input type="radio" name={name} checked={value === t.id} onChange={() => onChange(t.id)} />
                {t.name}
              </label>
            ))}
            {g.teachers.length === 0 && <span style={{ fontSize: 12, color: 'var(--sub)' }}>—</span>}
          </div>
        </div>
      ))}
    </div>
  );
}

/** 表格裡空間不夠分欄時用：下拉選單依同樣五類分組 */
export function TeacherOptgroups({ teachers, groups }: { teachers: Teacher[]; groups: Record<string, TeacherGroup> }) {
  return (
    <>
      {groupTeachers(teachers, groups)
        .filter((g) => g.teachers.length > 0)
        .map((g) => (
          <optgroup key={g.group} label={g.group}>
            {g.teachers.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </optgroup>
        ))}
    </>
  );
}
