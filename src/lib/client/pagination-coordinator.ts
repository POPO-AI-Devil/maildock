export interface RefreshRequestHandle {
  epoch: number;
  signal: AbortSignal;
  isCurrent: () => boolean;
  finish: () => void;
}

export interface LoadMoreRequestHandle {
  epoch: number;
  token: number;
  signal: AbortSignal;
  isCurrent: () => boolean;
  finish: () => void;
}

export interface PaginationRequestCoordinator {
  beginRefresh: () => RefreshRequestHandle;
  beginLoadMore: () => LoadMoreRequestHandle | null;
  cancelAll: () => void;
  isRefreshing: () => boolean;
  isLoadingMore: () => boolean;
  getEpoch: () => number;
}

/**
 * Coordinates first-page refreshes (view switches / manual reloads) against incremental
 * "load more" page fetches so that:
 * 1. A refresh always supersedes and aborts any prior refresh or in-flight load-more request.
 * 2. Load-more cannot start while a refresh or another load-more is active.
 * 3. Every started handle releases only its own lock in `finish()`, preventing deadlocks when
 *    overlapping refreshes interrupt each other or abort/throw.
 */
export function createPaginationRequestCoordinator(): PaginationRequestCoordinator {
  let epoch = 0;
  let activeRefreshEpoch: number | null = null;
  let loadMoreToken = 0;
  let activeLoadMoreToken: number | null = null;
  let refreshController: AbortController | null = null;
  let loadMoreController: AbortController | null = null;

  const abortLoadMore = () => {
    if (loadMoreController) {
      loadMoreController.abort();
      loadMoreController = null;
    }
    activeLoadMoreToken = null;
  };

  const abortRefresh = () => {
    if (refreshController) {
      refreshController.abort();
      refreshController = null;
    }
    activeRefreshEpoch = null;
  };

  return {
    beginRefresh(): RefreshRequestHandle {
      abortRefresh();
      abortLoadMore();

      const myEpoch = ++epoch;
      activeRefreshEpoch = myEpoch;
      const controller = new AbortController();
      refreshController = controller;
      let finished = false;

      return {
        epoch: myEpoch,
        signal: controller.signal,
        isCurrent: () => epoch === myEpoch && !controller.signal.aborted,
        finish: () => {
          if (finished) return;
          finished = true;
          if (activeRefreshEpoch === myEpoch) {
            activeRefreshEpoch = null;
          }
          if (refreshController === controller) {
            refreshController = null;
          }
        },
      };
    },

    beginLoadMore(): LoadMoreRequestHandle | null {
      if (activeRefreshEpoch !== null || activeLoadMoreToken !== null) {
        return null;
      }

      const myEpoch = epoch;
      const myToken = ++loadMoreToken;
      activeLoadMoreToken = myToken;
      const controller = new AbortController();
      loadMoreController = controller;
      let finished = false;

      return {
        epoch: myEpoch,
        token: myToken,
        signal: controller.signal,
        isCurrent: () =>
          epoch === myEpoch &&
          activeLoadMoreToken === myToken &&
          !controller.signal.aborted,
        finish: () => {
          if (finished) return;
          finished = true;
          if (activeLoadMoreToken === myToken) {
            activeLoadMoreToken = null;
          }
          if (loadMoreController === controller) {
            loadMoreController = null;
          }
        },
      };
    },

    cancelAll(): void {
      epoch += 1;
      abortRefresh();
      abortLoadMore();
    },

    isRefreshing: () => activeRefreshEpoch !== null,
    isLoadingMore: () => activeLoadMoreToken !== null,
    getEpoch: () => epoch,
  };
}
