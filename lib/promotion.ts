// 升留級判定（成績單 PDF／Word／Excel 共用）：
//   升級成績 = 學年學業平均 +（上學期獎懲分 + 下學期獎懲分）÷ 2
// 升級成績 >= 60 寫「升級」，未滿寫「留級」。只在下學期成績單、且上下學期的學業平均都有
// 的時候判定；沒有獎懲紀錄的學期以 0 分計。
type TermLike = { academicAverage: { total: number | null }; disciplineAdjustment?: number | null };

export type PromotionSummary = { academic: number; bonus: number; total: number; result: '升級' | '留級' };

// 修掉浮點誤差的小數兩位四捨五入（跟 ReportCardDocument 的學年成績欄同一種算法）。
function round2(n: number): number {
  return Math.round(Number((n * 100).toPrecision(15))) / 100;
}

export function annualDisciplineBonus(terms: { 上學期: TermLike | null; 下學期: TermLike | null }): number {
  return round2((Number(terms.上學期?.disciplineAdjustment ?? 0) + Number(terms.下學期?.disciplineAdjustment ?? 0)) / 2);
}

export function promotionSummary(
  currentTerm: string,
  terms: { 上學期: TermLike | null; 下學期: TermLike | null }
): PromotionSummary | null {
  if (currentTerm !== '下學期') return null;
  const spring = terms.上學期?.academicAverage.total;
  const fall = terms.下學期?.academicAverage.total;
  if (spring == null || fall == null) return null;
  const academic = round2((Number(spring) + Number(fall)) / 2);
  const bonus = annualDisciplineBonus(terms);
  const total = round2(academic + bonus);
  return { academic, bonus, total, result: total >= 60 ? '升級' : '留級' };
}
