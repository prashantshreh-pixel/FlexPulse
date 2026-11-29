const SPECIAL_IMAGE_NAMES: Record<string, string> = {
  'Pec Deck / Chest Fly Machine': 'Pec Deck,Chest Fly Machine',
  'Pull-Up / Chin-Up': 'Pull-Up - Chin-Up',
};

export function getExerciseImageUrl(exerciseName: string): string {
  const trimmed = (exerciseName || '').trim();
  const baseName = SPECIAL_IMAGE_NAMES[trimmed] || trimmed.replace(/\//g, '-');
  return `/images/exercises/${encodeURIComponent(baseName)}.jpg`;
}
