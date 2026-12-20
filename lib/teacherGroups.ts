import { supabase } from '@/lib/supabaseClient';
import { resolveCurrentTerm } from '@/lib/academicTerm';

// 代課教師挑選分欄：導師依本學年導師班的部別，沒有導師班的是「專任」。
export const TEACHER_GROUPS = ['幼兒園', '小學', '國中', '高中', '專任'] as const;
export type TeacherGroup = (typeof TEACHER_GROUPS)[number];

const DEPT_TO_GROUP: Record<string, TeacherGroup> = { 幼兒園: '幼兒園', 國小: '小學', 國中: '國中', 高中: '高中' };

export async function fetchTeacherGroups(): Promise<Record<string, TeacherGroup>> {
  const term = await resolveCurrentTerm();
  if (!term) return {};
  const { data } = await supabase.from('classes').select('homeroom_teacher_id, department').eq('academic_year', term.academic_year).not('homeroom_teacher_id', 'is', null);
  const out: Record<string, TeacherGroup> = {};
  (data ?? []).forEach((c: any) => {
    const g = DEPT_TO_GROUP[c.department];
    if (g) out[c.homeroom_teacher_id] = g;
  });
  return out;
}

export function groupTeachers<T extends { id: string }>(list: T[], groups: Record<string, TeacherGroup>): { group: TeacherGroup; teachers: T[] }[] {
  return TEACHER_GROUPS.map((group) => ({ group, teachers: list.filter((t) => (groups[t.id] ?? '專任') === group) }));
}
