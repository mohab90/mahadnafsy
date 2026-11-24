import { useState } from 'react';
import { useRememberedState } from '../../../../lib/rememberedState';

export const useDaqqiViewFilters = () => {
  const [daqqiView, setDaqqiView] = useRememberedState<'table' | 'calendar'>('dokki.view', 'table');
  const [daqqiFilterCourse, setDaqqiFilterCourse] = useRememberedState('dokki.course', '');
  const [daqqiFilterInstructor, setDaqqiFilterInstructor] = useRememberedState('dokki.instructor', '');
  const [daqqiFilterDay, setDaqqiFilterDay] = useRememberedState('dokki.day', '');
  const [daqqiFilterTimeSlot, setDaqqiFilterTimeSlot] = useRememberedState('dokki.slot', '');
  const [daqqiFilterStatus, setDaqqiFilterStatus] = useRememberedState('dokki.status', '');
  const [daqqiFilterReception, setDaqqiFilterReception] = useRememberedState('dokki.reception', '');
  // «الجديدة بس»: rounds not started or on their first two lectures (24 Nov 2026).
  const [daqqiOnlyNew, setDaqqiOnlyNew] = useRememberedState('dokki.onlyNew', false);

  const hasDaqqiFilters = Boolean(
    daqqiFilterCourse ||
    daqqiFilterInstructor ||
    daqqiFilterDay ||
    daqqiFilterTimeSlot ||
    daqqiFilterStatus ||
    daqqiFilterReception ||
    daqqiOnlyNew,
  );

  const clearDaqqiFilters = () => {
    setDaqqiFilterCourse('');
    setDaqqiFilterInstructor('');
    setDaqqiFilterDay('');
    setDaqqiFilterTimeSlot('');
    setDaqqiFilterStatus('');
    setDaqqiFilterReception('');
    setDaqqiOnlyNew(false);
  };

  return {
    daqqiView,
    setDaqqiView,
    daqqiFilterCourse,
    setDaqqiFilterCourse,
    daqqiFilterInstructor,
    setDaqqiFilterInstructor,
    daqqiFilterDay,
    setDaqqiFilterDay,
    daqqiFilterTimeSlot,
    setDaqqiFilterTimeSlot,
    daqqiFilterStatus,
    setDaqqiFilterStatus,
    daqqiFilterReception,
    setDaqqiFilterReception,
    daqqiOnlyNew,
    setDaqqiOnlyNew,
    hasDaqqiFilters,
    clearDaqqiFilters,
  };
};
