import { describe, expect, it } from 'vitest';
import { profileAt, scrollDrivesProfile, scrollTopFor } from '../../src/lib/fit-scroll';

const track = { start: 1000, length: 1500, profiles: 3 };

describe('Es para ti: perfil activo segun el scroll del tramo fijo', () => {
  it('antes del tramo queda el primer perfil y despues el ultimo', () => {
    expect(profileAt(0, track)).toBe(0);
    expect(profileAt(999, track)).toBe(0);
    expect(profileAt(2500, track)).toBe(2);
    expect(profileAt(9000, track)).toBe(2);
  });

  it('cada perfil queda activo alrededor de su parada y cambia a mitad de camino hacia la siguiente', () => {
    expect(profileAt(1000, track)).toBe(0);
    expect(profileAt(1249, track)).toBe(0);
    expect(profileAt(1250, track)).toBe(1);
    expect(profileAt(1500, track)).toBe(1);
    expect(profileAt(1749, track)).toBe(1);
    expect(profileAt(1750, track)).toBe(2);
    expect(profileAt(2000, track)).toBe(2);
  });

  it('solo un tramo con recorrido deja que el scroll elija el perfil', () => {
    expect(scrollDrivesProfile(track)).toBe(true);
    expect(scrollDrivesProfile({ start: 1000, length: 0, profiles: 3 })).toBe(false);
  });

  it('un tramo sin recorrido deja el primer perfil', () => {
    expect(profileAt(1200, { start: 1000, length: 0, profiles: 3 })).toBe(0);
  });

  it('el primer perfil es el marcador: su parada es el inicio del tramo fijo, y cada perfil siguiente esta un paso despues', () => {
    expect(scrollTopFor(0, track)).toBe(1000);
    expect(scrollTopFor(1, track)).toBe(1500);
    expect(scrollTopFor(2, track)).toBe(2000);
  });

  it('un perfil fuera de rango se lleva al extremo mas cercano', () => {
    expect(scrollTopFor(-1, track)).toBe(1000);
    expect(scrollTopFor(7, track)).toBe(2000);
  });

  it('un scroll que cae a unos pixeles de una parada deja activo ese perfil', () => {
    for (let profile = 0; profile < track.profiles; profile += 1) {
      expect(profileAt(scrollTopFor(profile, track) - 0.6, track)).toBe(profile);
      expect(profileAt(scrollTopFor(profile, track) + 0.6, track)).toBe(profile);
    }
  });

  it('ir al tramo de un perfil lo deja activo, con cualquier geometria', () => {
    for (const geometry of [track, { start: 3217.4, length: 1803.6, profiles: 3 }, { start: 0, length: 999, profiles: 4 }]) {
      for (let profile = 0; profile < geometry.profiles; profile += 1) {
        expect(profileAt(scrollTopFor(profile, geometry), geometry)).toBe(profile);
      }
    }
  });
});
