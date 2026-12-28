import { constructCommand } from '../../scripts/core/command-registry/owner-commands.js'

export const BANNER = String.raw`
  ███╗   ███╗██╗██╗  ██╗ ██████╗ ███████╗██╗  ██╗██╗
  ████╗ ████║██║██║ ██╔╝██╔═══██╗██╔════╝██║  ██║██║
  ██╔████╔██║██║█████╔╝ ██║   ██║███████╗███████║██║
  ██║╚██╔╝██║██║██╔═██╗ ██║   ██║╚════██║██╔══██║██║
  ██║ ╚═╝ ██║██║██║  ██╗╚██████╔╝███████║██║  ██║██║
  ╚═╝     ╚═╝╚═╝╚═╝  ╚═╝ ╚═════╝ ╚══════╝╚═╝  ╚═╝╚═╝`

export const BUS_PICKER_MARK = '[v]'
export const BUS_PICKER_LORE = { title: 'switch the bus this tab shows', unfolded: '[^]', mark: (current: boolean) => current ? '●' : '○', waits: (count: number) => `${count} ${count === 1 ? 'owner wait' : 'owner waits'}`, folderUnknown: (label: string) => `the folder of ${label} is not known here · the terminal opens in the folder it opened in before · run ${constructCommand('board')} in that repository once to record it` }
