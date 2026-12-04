// The indices of the folds opened in one drawn reply block.
export type OpenFolds = readonly number[]

declare module 'claude-code' {
  interface PluginState {
    'reply-folds': {
      // The search band's text; empty when not searching.
      query: string
      // Whether the search band is expanded past its magnifier.
      searchOpen: boolean
      // Whether any reply in this session holds a fold (shows the band).
      hasFolds: boolean
      // Per drawn reply block: the indices of the folds the person opened.
      open: StateFamily<OpenFolds>
    }
  }
}

