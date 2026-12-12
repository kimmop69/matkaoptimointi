export type TravelProfile = {
  homeAddress: string;
  adults: { workplace: string; remote: boolean; dayPrice: number }[];
  childAges: number[];
  workStart: string;
  workEnd: string;
  airportBuffer: number;
};

const storageKey = 'travel-optimiser.profile.v1';

export function parseTravelProfile(value: unknown): TravelProfile {
  if (!value || typeof value !== 'object') throw new Error('Invalid profile');
  const profile = value as TravelProfile;
  const time = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
  if (typeof profile.homeAddress !== 'string' || !profile.homeAddress.trim() || profile.homeAddress.length > 120 ||
      !Array.isArray(profile.adults) || profile.adults.length < 1 ||
      !Array.isArray(profile.childAges) || profile.adults.length + profile.childAges.length > 9 ||
      profile.childAges.some(age => !Number.isInteger(age) || age < 0 || age > 17) ||
      profile.adults.some(adult => !adult || typeof adult.workplace !== 'string' || adult.workplace.length > 120 ||
        typeof adult.remote !== 'boolean' || !Number.isFinite(adult.dayPrice) || adult.dayPrice < 0 || adult.dayPrice >= 100_000) ||
      typeof profile.workStart !== 'string' || !time.test(profile.workStart) ||
      typeof profile.workEnd !== 'string' || !time.test(profile.workEnd) || profile.workStart >= profile.workEnd ||
      !Number.isInteger(profile.airportBuffer) || profile.airportBuffer < 0 || profile.airportBuffer > 1440) {
    throw new Error('Invalid profile');
  }
  return profile;
}

export function readTravelProfile(): TravelProfile | null {
  try {
    return parseTravelProfile(JSON.parse(localStorage.getItem(storageKey) ?? 'null'));
  } catch {
    return null;
  }
}

export function saveTravelProfile(profile: TravelProfile | null) {
  try {
    if (profile) localStorage.setItem(storageKey, JSON.stringify(profile));
    else localStorage.removeItem(storageKey);
    return true;
  } catch {
    return false;
  }
}
