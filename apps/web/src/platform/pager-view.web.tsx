'use client';

import React, { forwardRef, useImperativeHandle, useMemo } from 'react';
import { createStore, useStore } from 'zustand';
import { View } from 'react-native';

type PagerViewProps = {
  children?: React.ReactNode;
  initialPage?: number;
  onPageSelected?: (event: { nativeEvent: { position: number } }) => void;
  style?: unknown;
};

const PagerView = forwardRef(function PagerView(
  { children, initialPage = 0, onPageSelected, style }: PagerViewProps,
  ref,
) {
  const pages = useMemo(() => React.Children.toArray(children), [children]);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- initialPage seeds the pager once per mount
  const pager = useMemo(() => createStore<{ page: number }>()(() => ({ page: initialPage })), []);
  const page = useStore(pager, (s) => s.page);
  const setPage = (position: number) => pager.setState({ page: position });

  useImperativeHandle(ref, () => ({
    setPage: (position: number) => {
      setPage(position);
      onPageSelected?.({ nativeEvent: { position } });
    },
    setPageWithoutAnimation: (position: number) => {
      setPage(position);
      onPageSelected?.({ nativeEvent: { position } });
    },
  }));

  return <View style={style as any}>{pages[page] ?? null}</View>;
});

export default PagerView;
export function usePagerView() {
  return {};
}
