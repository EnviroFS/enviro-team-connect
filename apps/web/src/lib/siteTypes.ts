'use client';

import type { CustomSiteType } from '@enviro/shared';
import { useEffect, useState } from 'react';
import { api } from './api';

/** Dropdown values for the owner's own types are prefixed so they can't clash with the standard ones. */
export const SAVED_PREFIX = 'saved:';

/** Loads the custom site types already in use (e.g. "Church hall"), most used first. */
export function useCustomSiteTypes() {
  const [types, setTypes] = useState<CustomSiteType[]>([]);
  useEffect(() => {
    api<CustomSiteType[]>('/sites/custom-types')
      .then(setTypes)
      .catch(() => setTypes([]));
  }, []);
  return types;
}
