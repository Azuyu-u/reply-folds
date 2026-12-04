import type { ClientModule } from 'claude-code'

// The magnifier beside the message box. A left click tells the hooks module
// to open or close the search band; it draws nothing else.
export type SearchIconProps = { isOpen: boolean }

const SearchIcon: ClientModule<SearchIconProps> = (props, surface) => {
  surface.onPointer(event => {
    if (event.type === 'up' && event.button === 'left') surface.post({ toggle: true })
  })
  const { Text } = surface.elements
  // Beside the prompt the desktop ignores a Text's size, so only the weight shows.
  return Text({ children: '🔎︎', weight: props.isOpen ? 'bold' : 'semibold' })
}

export default SearchIcon
