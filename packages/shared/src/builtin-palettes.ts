import type { PaletteDefinition } from './palettes.js'

/** The palettes of the devtool, by slug, in the order of the menu: the default one first, which sets no color. */
export const BUILTIN_PALETTES: Record<string, PaletteDefinition> = {
  'default': { name: 'Default', family: 'Devtool', light: {}, dark: {} },
  'coffee': {
    name: 'Coffee',
    family: 'Devtool',
    light: {
      background: 'color-mix(in oklab, #e3e1d9 45%, white)', foreground: '#1a1210', card: 'white', primary: '#332522', primaryForeground: '#eacca6',
      secondaryForeground: '#332522', mutedForeground: 'color-mix(in oklab, #999791 55%, #1a1210)', accentForeground: '#332522',
      destructive: '#9a3b3b', border: '#e3e1d9', input: 'color-mix(in oklab, #e3e1d9 80%, #999791)', ring: '#d4a574',
      sidebar: 'color-mix(in oklab, #e3e1d9 75%, white)', sidebarAccentForeground: '#332522',
      terminal: {
        info: { background: '#eacca6', foreground: '#332522' },
        ansi: ['#332522', '#9a3b3b', '#3f7a55', '#a67c52', '#3d6694', '#8a4f66', '#3b7a76', '#999791', '#5b4842', '#b04848', '#4a8a62', '#b88a5c', '#4a78aa', '#9c5c76', '#468a85', '#1a1210']
      },
      editor: {
        background: '#fbf7f1', selection: '#eacca6', cursor: '#a67c52'
      }
    },
    dark: {
      background: '#090505', foreground: '#e3e1d9', card: '#1a1210', popover: '#251a18', primary: '#d4a574', primaryForeground: '#090505',
      mutedForeground: '#999791', accentForeground: '#eacca6', destructive: 'color-mix(in oklab, #9a3b3b 70%, white)', border: '#332522',
      input: 'color-mix(in oklab, #332522 85%, #e3e1d9)', sidebarAccentForeground: '#eacca6',
      terminal: {
        info: { background: '#332522', foreground: '#eacca6' },
        ansi: ['#2e211d', '#f2b2a0', '#b5e2c6', '#d4a574', '#a9c8f0', '#e2b583', '#b5e2c6', '#e3e1d9', '#3a2a25', '#f2b2a0', '#b5e2c6', '#e2b583', '#a9c8f0', '#eacca6', '#b5e2c6', '#f6efe6']
      },
      editor: {
        background: '#120c0a', foreground: '#f6efe6', selection: '#3a2a25'
      }
    }
  },
  'appsys': {
    name: 'AppSys',
    family: 'Devtool',
    light: {
      background: 'oklch(0.972 0.01 250)', foreground: 'oklch(0.21 0.035 250)', card: 'oklch(1 0 0)', primary: 'oklch(0.52 0.19 258)',
      primaryForeground: 'oklch(0.985 0.005 250)', secondaryForeground: 'oklch(0.3 0.06 252)', mutedForeground: 'oklch(0.5 0.035 252)',
      accentForeground: 'oklch(0.42 0.17 272)', border: 'oklch(0.9 0.02 250)', input: 'oklch(0.89 0.022 250)', ring: 'oklch(0.62 0.17 258)',
      sidebar: 'oklch(0.955 0.014 250)',
      terminal: {
        background: 'oklch(0.99 0.004 250)', foreground: 'oklch(0.21 0.035 250)', cursor: 'oklch(0.52 0.19 258)', selection: 'oklch(0.9 0.05 264)',
        info: { background: 'oklch(0.9 0.05 264)', foreground: 'oklch(0.42 0.17 272)' },
        ansi: ['#2e3436', '#cc0000', '#4e9a06', '#c4a000', '#3465a4', '#75507b', '#06989a', '#d3d7cf', '#555753', '#ef2929', '#8ae234', '#fce94f', '#729fcf', '#ad7fa8', '#34e2e2', '#eeeeec']
      },
      editor: {
        background: '#fafcfe', foreground: '#0b1928', selection: '#cddeff', cursor: '#0462d3'
      }
    },
    dark: {
      background: 'oklch(0.18 0.028 250)', foreground: 'oklch(0.97 0.008 250)', card: 'oklch(0.225 0.032 250)', primary: 'oklch(0.7 0.15 255)',
      primaryForeground: 'oklch(0.18 0.035 255)', mutedForeground: 'oklch(0.72 0.03 250)', accentForeground: 'oklch(0.93 0.04 268)',
      border: 'oklch(0.9 0.03 250 / 12%)', input: 'oklch(0.9 0.03 250 / 16%)', ring: 'oklch(0.6 0.15 255)', sidebar: 'oklch(0.2 0.03 250)',
      terminal: {
        background: 'oklch(0.16 0.026 250)', foreground: 'oklch(0.97 0.008 250)', cursor: 'oklch(0.7 0.15 255)', selection: 'oklch(0.32 0.07 268)',
        info: { background: 'oklch(0.32 0.07 268)', foreground: 'oklch(0.93 0.04 268)' }
      },
      editor: {
        background: '#050e18', foreground: '#f1f6fa', selection: '#233056', cursor: '#59a0f9'
      }
    }
  },
  'vscode': {
    name: 'VS Code',
    family: 'VS Code',
    light: {
      background: '#f8f8f8', foreground: '#3b3b3b', mutedForeground: '#616161', border: '#e5e5e5', input: '#cecece', primary: '#005fb8',
      destructive: '#f85149', valid: '#107c10',
      terminal: {
        cursor: '#005fb8',
        info: { background: '#f2f2f2', foreground: '#005fb8' },
        ansi: ['#000000', '#cd3131', '#107c10', '#949800', '#0451a5', '#bc05bc', '#0598bc', '#555555', '#666666', '#f14c4c', '#14ce14', '#b5ba00', '#3b8eea', '#d670d6', '#29b8db', '#a5a5a5']
      },
      editor: {
        background: '#ffffff', selection: '#add6ff', lineHighlight: '#eeeeee', lineHighlightStyle: 'border', lineNumber: '#6e7681',
        lineNumberActive: '#171184', cursor: '#000000',
        syntax: {
          keyword: '#0000ff', control: '#af00db', string: '#a31515', escape: '#ee0000', regexp: '#811f3f', number: '#098658', comment: '#008000',
          docComment: '#008000', type: '#267f99', function: '#795e26', variable: '#001080', constant: '#0000ff', literal: '#0000ff',
          delimiter: '#3b3b3b', operator: '#000000', tag: '#800000', tagPunctuation: '#800000', attribute: '#e50000', key: '#0451a5',
          yamlKey: '#800000', yamlValue: '#0000ff', anchor: '#267f99', annotation: '#3b3b3b', heading: '#800000', link: '#3b3b3b', code: '#800000',
          invalid: '#cd3131'
        },
        styles: { heading: 'bold', link: 'underline' }
      }
    },
    dark: {
      background: '#181818', foreground: '#cccccc', mutedForeground: '#9d9d9d', border: '#2b2b2b', input: '#3c3c3c', primary: '#0078d4',
      destructive: '#f85149', valid: '#0dbc79',
      terminal: {
        cursor: '#cccccc',
        info: { background: '#2a2d2e', foreground: '#4daafc' },
        ansi: ['#000000', '#cd3131', '#0dbc79', '#e5e510', '#2472c8', '#bc3fbc', '#11a8cd', '#e5e5e5', '#666666', '#f14c4c', '#23d18b', '#f5f543', '#3b8eea', '#d670d6', '#29b8db', '#e5e5e5']
      },
      editor: {
        background: '#1f1f1f', selection: '#264f78', lineHighlight: '#282828', lineHighlightStyle: 'border', lineNumber: '#6e7681', cursor: '#aeafad',
        syntax: {
          keyword: '#569cd6', control: '#c586c0', string: '#ce9178', escape: '#d7ba7d', regexp: '#d16969', number: '#b5cea8', comment: '#6a9955',
          docComment: '#6a9955', type: '#4ec9b0', function: '#dcdcaa', variable: '#9cdcfe', constant: '#569cd6', literal: '#569cd6',
          delimiter: '#cccccc', operator: '#d4d4d4', tag: '#569cd6', tagPunctuation: '#808080', attribute: '#9cdcfe', key: '#9cdcfe',
          yamlKey: '#569cd6', yamlValue: '#ce9178', anchor: '#4ec9b0', annotation: '#cccccc', heading: '#569cd6', link: '#cccccc', code: '#ce9178',
          invalid: '#f44747'
        },
        styles: { heading: 'bold', link: 'underline' }
      }
    }
  },
  'vscode-classic': {
    name: 'VS Code Classic',
    family: 'VS Code',
    light: {
      background: '#f3f3f3', foreground: '#616161', mutedForeground: '#717171', border: '#cbcbcb', input: '#d4d4d4', primary: '#007acc',
      destructive: '#a1260d', valid: '#107c10',
      terminal: {
        foreground: '#333333', cursor: '#333333',
        info: { background: '#e8e8e8', foreground: '#006ab1' },
        ansi: ['#000000', '#cd3131', '#107c10', '#949800', '#0451a5', '#bc05bc', '#0598bc', '#555555', '#666666', '#f14c4c', '#14ce14', '#b5ba00', '#3b8eea', '#d670d6', '#29b8db', '#a5a5a5']
      },
      editor: {
        background: '#ffffff', foreground: '#000000', selection: '#add6ff', lineHighlight: '#eeeeee', lineHighlightStyle: 'border',
        lineNumber: '#237893', lineNumberActive: '#0b216f', cursor: '#000000',
        syntax: {
          keyword: '#0000ff', control: '#af00db', string: '#a31515', escape: '#ee0000', regexp: '#811f3f', number: '#098658', comment: '#008000',
          docComment: '#008000', type: '#267f99', function: '#795e26', variable: '#001080', constant: '#0000ff', literal: '#0000ff',
          delimiter: '#000000', operator: '#000000', tag: '#800000', tagPunctuation: '#800000', attribute: '#e50000', key: '#0451a5',
          yamlKey: '#800000', yamlValue: '#0000ff', anchor: '#267f99', annotation: '#000000', heading: '#800000', link: '#000000', code: '#800000',
          invalid: '#cd3131'
        },
        styles: { heading: 'bold', link: 'underline' }
      }
    },
    dark: {
      background: '#252526', foreground: '#cccccc', mutedForeground: '#9a9a9b', border: '#454545', input: '#303031', primary: '#0e639c',
      destructive: '#f48771', valid: '#0dbc79',
      terminal: {
        foreground: '#cccccc', cursor: '#cccccc',
        info: { background: '#2a2d2e', foreground: '#3794ff' },
        ansi: ['#000000', '#cd3131', '#0dbc79', '#e5e510', '#2472c8', '#bc3fbc', '#11a8cd', '#e5e5e5', '#666666', '#f14c4c', '#23d18b', '#f5f543', '#3b8eea', '#d670d6', '#29b8db', '#e5e5e5']
      },
      editor: {
        background: '#1e1e1e', foreground: '#d4d4d4', selection: '#264f78', lineHighlight: '#282828', lineHighlightStyle: 'border',
        lineNumber: '#858585', lineNumberActive: '#c6c6c6', cursor: '#aeafad',
        syntax: {
          keyword: '#569cd6', control: '#c586c0', string: '#ce9178', escape: '#d7ba7d', regexp: '#d16969', number: '#b5cea8', comment: '#6a9955',
          docComment: '#6a9955', type: '#4ec9b0', function: '#dcdcaa', variable: '#9cdcfe', constant: '#569cd6', literal: '#569cd6',
          delimiter: '#d4d4d4', operator: '#d4d4d4', tag: '#569cd6', tagPunctuation: '#808080', attribute: '#9cdcfe', key: '#9cdcfe',
          yamlKey: '#569cd6', yamlValue: '#ce9178', anchor: '#4ec9b0', annotation: '#d4d4d4', heading: '#569cd6', link: '#d4d4d4', code: '#ce9178',
          invalid: '#f44747'
        },
        styles: { heading: 'bold', link: 'underline' }
      }
    }
  },
  'catppuccin': {
    name: 'Catppuccin',
    family: 'VS Code',
    light: {
      background: '#e6e9ef', card: '#eff1f5', foreground: '#4c4f69', mutedForeground: '#6c6f85', border: '#ccd0da', input: '#bcc0cc',
      primary: '#8839ef', primaryForeground: '#eff1f5', destructive: '#d20f39', valid: '#40a02b',
      terminal: {
        selection: '#acb0be',
        ansi: ['#5c5f77', '#d20f39', '#40a02b', '#df8e1d', '#1e66f5', '#ea76cb', '#179299', '#acb0be', '#6c6f85', '#de293e', '#49af3d', '#eea02d', '#456eff', '#fe85d8', '#2d9fa8', '#bcc0cc']
      },
      editor: {
        background: '#eff1f5', selection: '#cccfd7', lineHighlight: '#e3e6eb', lineNumber: '#8c8fa1', lineNumberActive: '#8839ef', cursor: '#dc8a78',
        brackets: ['#d20f39', '#fe640b', '#df8e1d', '#40a02b', '#209fb5', '#8839ef'],
        syntax: {
          keyword: '#8839ef', control: '#8839ef', string: '#40a02b', escape: '#ea76cb', regexp: '#4c4f69', number: '#fe640b', comment: '#7c7f93',
          docComment: '#7c7f93', type: '#df8e1d', function: '#1e66f5', variable: '#4c4f69', constant: '#fe640b', literal: '#fe640b',
          delimiter: '#7c7f93', operator: '#179299', tag: '#1e66f5', tagPunctuation: '#179299', attribute: '#df8e1d', key: '#1e66f5',
          yamlKey: '#1e66f5', yamlValue: '#40a02b', anchor: '#df8e1d', annotation: '#1e66f5', heading: '#d20f39', link: '#1e66f5', code: '#40a02b',
          invalid: '#4c4f69'
        },
        styles: { comment: 'italic', docComment: 'italic', type: 'italic', function: 'italic', annotation: 'italic' }
      }
    },
    dark: {
      background: '#181825', card: '#1e1e2e', foreground: '#cdd6f4', mutedForeground: '#a6adc8', border: '#313244', input: '#45475a',
      primary: '#cba6f7', primaryForeground: '#11111b', destructive: '#f38ba8', valid: '#a6e3a1',
      terminal: {
        selection: '#585b70',
        ansi: ['#45475a', '#f38ba8', '#a6e3a1', '#f9e2af', '#89b4fa', '#f5c2e7', '#94e2d5', '#a6adc8', '#585b70', '#f37799', '#89d88b', '#ebd391', '#74a8fc', '#f2aede', '#6bd7ca', '#bac2de']
      },
      editor: {
        background: '#1e1e2e', selection: '#3b3d4f', lineHighlight: '#2a2b3c', lineNumber: '#7f849c', lineNumberActive: '#cba6f7', cursor: '#f5e0dc',
        brackets: ['#f38ba8', '#fab387', '#f9e2af', '#a6e3a1', '#74c7ec', '#cba6f7'],
        syntax: {
          keyword: '#cba6f7', control: '#cba6f7', string: '#a6e3a1', escape: '#f5c2e7', regexp: '#cdd6f4', number: '#fab387', comment: '#9399b2',
          docComment: '#9399b2', type: '#f9e2af', function: '#89b4fa', variable: '#cdd6f4', constant: '#fab387', literal: '#fab387',
          delimiter: '#9399b2', operator: '#94e2d5', tag: '#89b4fa', tagPunctuation: '#94e2d5', attribute: '#f9e2af', key: '#89b4fa',
          yamlKey: '#89b4fa', yamlValue: '#a6e3a1', anchor: '#f9e2af', annotation: '#89b4fa', heading: '#f38ba8', link: '#89b4fa', code: '#a6e3a1',
          invalid: '#cdd6f4'
        },
        styles: { comment: 'italic', docComment: 'italic', type: 'italic', function: 'italic', annotation: 'italic' }
      }
    }
  },
  'nord': {
    name: 'Nord',
    family: 'VS Code',
    light: {
      background: '#e5e9f0', card: '#eceff4', foreground: '#2e3440', mutedForeground: '#4c566a', border: '#d8dee9', input: '#d8dee9',
      primary: '#5e81ac', primaryForeground: '#eceff4', destructive: '#bf616a', valid: '#a3be8c',
      terminal: {
        ansi: ['#3b4252', '#bf616a', '#a3be8c', '#d08770', '#5e81ac', '#b48ead', '#88c0d0', '#e5e9f0', '#4c566a', '#bf616a', '#a3be8c', '#ebcb8b', '#81a1c1', '#b48ead', '#8fbcbb', '#eceff4']
      },
      editor: {
        background: '#eceff4', selection: '#d8dee9', cursor: '#2e3440'
      }
    },
    dark: {
      background: '#2e3440', card: '#3b4252', foreground: '#eceff4', mutedForeground: '#a5abb6', border: '#434c5e', input: '#4c566a',
      primary: '#88c0d0', primaryForeground: '#2e3440', destructive: '#bf616a', valid: '#a3be8c',
      terminal: {
        selection: '#4c566a',
        ansi: ['#3b4252', '#bf616a', '#a3be8c', '#ebcb8b', '#81a1c1', '#b48ead', '#88c0d0', '#e5e9f0', '#4c566a', '#bf616a', '#a3be8c', '#ebcb8b', '#81a1c1', '#b48ead', '#8fbcbb', '#eceff4']
      },
      editor: {
        foreground: '#d8dee9', selection: '#3f4758', lineHighlight: '#3b4252', lineNumber: '#4c566a', cursor: '#d8dee9',
        brackets: ['#8fbcbb', '#88c0d0', '#81a1c1', '#5e81ac', '#8fbcbb', '#88c0d0'],
        syntax: {
          keyword: '#81a1c1', control: '#81a1c1', string: '#a3be8c', escape: '#ebcb8b', regexp: '#ebcb8b', number: '#b48ead', comment: '#616e88',
          docComment: '#616e88', type: '#8fbcbb', function: '#88c0d0', variable: '#d8dee9', constant: '#81a1c1', literal: '#81a1c1',
          delimiter: '#eceff4', operator: '#81a1c1', tag: '#81a1c1', tagPunctuation: '#81a1c1', attribute: '#8fbcbb', key: '#8fbcbb',
          yamlKey: '#8fbcbb', yamlValue: '#a3be8c', anchor: '#d8dee9', annotation: '#d08770', heading: '#88c0d0', link: '#d8dee9', code: '#8fbcbb',
          invalid: '#d8dee9'
        },
        styles: { link: 'underline' }
      }
    }
  },
  'rose-pine': {
    name: 'Rosé Pine',
    family: 'VS Code',
    light: {
      background: '#faf4ed', card: '#fffaf3', foreground: '#575279', mutedForeground: '#797593', border: '#dfdad9', input: '#cecacd',
      primary: '#907aa9', primaryForeground: '#faf4ed', destructive: '#b4637a', valid: '#286983',
      terminal: {
        cursor: '#cecacd', selection: '#dfdad9',
        ansi: ['#f2e9e1', '#b4637a', '#286983', '#ea9d34', '#56949f', '#907aa9', '#d7827e', '#575279', '#9893a5', '#b4637a', '#286983', '#ea9d34', '#56949f', '#907aa9', '#d7827e', '#575279']
      },
      editor: {
        selection: '#efe9e5', lineHighlight: '#f3ede8', lineNumber: '#797593', cursor: '#9893a5',
        brackets: ['#d7abb3', '#91aeb8', '#f2c890', '#a8c4c6', '#e8bbb5', '#c5b7cb'],
        syntax: {
          keyword: '#286983', control: '#286983', string: '#ea9d34', escape: '#286983', regexp: '#ea9d34', number: '#d7827e', comment: '#9893a5',
          docComment: '#9893a5', type: '#56949f', function: '#d7827e', variable: '#575279', constant: '#d7827e', literal: '#d7827e',
          delimiter: '#797593', operator: '#286983', tag: '#56949f', tagPunctuation: '#9893a5', attribute: '#907aa9', key: '#56949f',
          yamlKey: '#56949f', yamlValue: '#ea9d34', anchor: '#56949f', annotation: '#797593', heading: '#56949f', link: '#575279', code: '#575279',
          invalid: '#b4637a'
        },
        styles: { comment: 'italic', docComment: 'italic', variable: 'italic', attribute: 'italic', heading: 'bold' }
      }
    },
    dark: {
      background: '#232136', card: '#2a273f', foreground: '#e0def4', mutedForeground: '#908caa', border: '#44415a', input: '#56526e',
      primary: '#c4a7e7', primaryForeground: '#232136', destructive: '#eb6f92', valid: '#9ccfd8',
      terminal: {
        cursor: '#56526e', selection: '#44415a',
        ansi: ['#393552', '#eb6f92', '#3e8fb0', '#f6c177', '#9ccfd8', '#c4a7e7', '#ea9a97', '#e0def4', '#6e6a86', '#eb6f92', '#3e8fb0', '#f6c177', '#9ccfd8', '#c4a7e7', '#ea9a97', '#e0def4']
      },
      editor: {
        selection: '#312f45', lineHighlight: '#2a283e', lineNumber: '#908caa', cursor: '#6e6a86',
        brackets: ['#874864', '#315873', '#8d7157', '#607887', '#875e67', '#74648f'],
        syntax: {
          keyword: '#3e8fb0', control: '#3e8fb0', string: '#f6c177', escape: '#3e8fb0', regexp: '#f6c177', number: '#ea9a97', comment: '#6e6a86',
          docComment: '#6e6a86', type: '#9ccfd8', function: '#ea9a97', variable: '#e0def4', constant: '#ea9a97', literal: '#ea9a97',
          delimiter: '#908caa', operator: '#3e8fb0', tag: '#9ccfd8', tagPunctuation: '#6e6a86', attribute: '#c4a7e7', key: '#9ccfd8',
          yamlKey: '#9ccfd8', yamlValue: '#f6c177', anchor: '#9ccfd8', annotation: '#908caa', heading: '#9ccfd8', link: '#e0def4', code: '#e0def4',
          invalid: '#eb6f92'
        },
        styles: { comment: 'italic', docComment: 'italic', variable: 'italic', attribute: 'italic', heading: 'bold' }
      }
    }
  },
  'tokyo-night': {
    name: 'Tokyo Night',
    family: 'VS Code',
    light: {
      background: '#d0d5e3', card: '#e1e2e7', foreground: '#3760bf', mutedForeground: '#6172b0', border: '#c4c8da', input: '#b7c1e3',
      primary: '#2e7de9', primaryForeground: '#e1e2e7', destructive: '#f52a65', valid: '#587539',
      terminal: {
        ansi: ['#b4b5b9', '#f52a65', '#587539', '#8c6c3e', '#2e7de9', '#9854f1', '#007197', '#6172b0', '#a1a6c5', '#ff4774', '#5c8524', '#a27629', '#358aff', '#a463ff', '#007ea8', '#3760bf']
      },
      editor: {
        background: '#e1e2e7', selection: '#b7c1e3', lineHighlight: '#c4c8da', lineNumber: '#a8aecb', lineNumberActive: '#b15c00', cursor: '#3760bf',
        brackets: ['#006a83', '#006a83', '#006a83', '#006a83', '#006a83', '#006a83'],
        syntax: {
          keyword: '#9854f1', control: '#9854f1', string: '#587539', escape: '#006a83', regexp: '#2e5857', number: '#b15c00', comment: '#848cb5',
          docComment: '#848cb5', type: '#3760bf', function: '#2e7de9', variable: '#3760bf', constant: '#b15c00', literal: '#b15c00',
          delimiter: '#006a83', operator: '#006a83', tag: '#f52a65', tagPunctuation: '#ba3c97', attribute: '#9854f1', key: '#07879d',
          yamlKey: '#f52a65', yamlValue: '#587539', anchor: '#3760bf', annotation: '#006a83', heading: '#006a83', link: '#387068', code: '#006a83',
          invalid: '#f52a65'
        },
        styles: { control: 'italic', comment: 'italic', docComment: 'italic', heading: 'bold', link: 'underline' }
      }
    },
    dark: {
      background: '#16161e', card: '#1a1b26', foreground: '#c0caf5', mutedForeground: '#737aa2', border: '#292e42', input: '#3b4261',
      primary: '#7aa2f7', primaryForeground: '#16161e', destructive: '#f7768e', valid: '#9ece6a',
      terminal: {
        ansi: ['#15161e', '#f7768e', '#9ece6a', '#e0af68', '#7aa2f7', '#bb9af7', '#7dcfff', '#a9b1d6', '#414868', '#ff899d', '#9fe044', '#faba4a', '#8db0ff', '#c7a9ff', '#a4daff', '#c0caf5']
      },
      editor: {
        background: '#1a1b26', selection: '#283457', lineHighlight: '#292e42', lineNumber: '#3b4261', lineNumberActive: '#ff9e64', cursor: '#c0caf5',
        brackets: ['#89ddff', '#89ddff', '#89ddff', '#89ddff', '#89ddff', '#89ddff'],
        syntax: {
          keyword: '#bb9af7', control: '#bb9af7', string: '#9ece6a', escape: '#89ddff', regexp: '#b4f9f8', number: '#ff9e64', comment: '#565f89',
          docComment: '#565f89', type: '#c0caf5', function: '#7aa2f7', variable: '#c0caf5', constant: '#ff9e64', literal: '#ff9e64',
          delimiter: '#89ddff', operator: '#89ddff', tag: '#f7768e', tagPunctuation: '#ba3c97', attribute: '#bb9af7', key: '#0db9d7',
          yamlKey: '#f7768e', yamlValue: '#9ece6a', anchor: '#c0caf5', annotation: '#89ddff', heading: '#89ddff', link: '#73daca', code: '#89ddff',
          invalid: '#f7768e'
        },
        styles: { control: 'italic', comment: 'italic', docComment: 'italic', heading: 'bold', link: 'underline' }
      }
    }
  },
  'jetbrains-islands': {
    name: 'JetBrains Islands',
    family: 'JetBrains',
    light: {
      background: '#e9eaee', card: '#ffffff', foreground: '#000000', mutedForeground: '#5f6269', border: '#dddfe4', input: '#d1d3d9',
      primary: '#3871e1', destructive: '#c54e58', valid: '#338555',
      terminal: {
        selection: '#d0dffe'
      },
      editor: {
        background: '#ffffff', foreground: '#080808', selection: '#a6d2ff', lineHighlight: '#f5f8fe', lineNumber: '#aeb3c2',
        lineNumberActive: '#767a8a', cursor: '#000000',
        brackets: ['#080808', '#080808', '#080808', '#080808', '#080808', '#080808'],
        syntax: {
          keyword: '#0033b3', control: '#0033b3', string: '#067d17', escape: '#0037a6', regexp: '#264eff', number: '#1750eb', comment: '#8c8c8c',
          docComment: '#8c8c8c', type: '#000000', function: '#00627a', variable: '#000000', constant: '#871094', literal: '#0033b3',
          delimiter: '#080808', operator: '#080808', tag: '#0033b3', tagPunctuation: '#080808', attribute: '#174ad4', key: '#871094',
          yamlKey: '#0033b3', yamlValue: '#080808', anchor: '#0000e6', annotation: '#9e880d', heading: '#871094', link: '#006dcc', code: '#067d17'
        },
        styles: { comment: 'italic', docComment: 'italic', constant: 'italic', heading: 'italic' }
      }
    },
    dark: {
      background: '#26282c', card: '#191a1c', foreground: '#d1d3d9', mutedForeground: '#9fa2a8', border: '#33353b', input: '#40434a',
      primary: '#3871e1', destructive: '#f57e84', valid: '#6db083',
      terminal: {
        cursor: '#d1d3d9', selection: '#2a4371',
        ansi: ['#000000', '#f0524f', '#5c962c', '#a68a0d', '#3993d4', '#a771bf', '#00a3a3', '#808080', '#595959', '#ff4050', '#4fc414', '#e5bf00', '#1fb0ff', '#ed7eed', '#00e5e5', '#ffffff']
      },
      editor: {
        background: '#191a1c', foreground: '#bcbec4', selection: '#214283', lineHighlight: '#1f2024', lineNumber: '#4b5059',
        lineNumberActive: '#a1a3ab', cursor: '#ced0d6',
        brackets: ['#bcbec4', '#bcbec4', '#bcbec4', '#bcbec4', '#bcbec4', '#bcbec4'],
        syntax: {
          keyword: '#cf8e6d', control: '#cf8e6d', string: '#6aab73', escape: '#cf8e6d', regexp: '#42c3d4', number: '#2aacb8', comment: '#7a7e85',
          docComment: '#5f826b', type: '#bcbec4', function: '#56a8f5', variable: '#bcbec4', constant: '#c77dbb', literal: '#cf8e6d',
          delimiter: '#bcbec4', operator: '#bcbec4', tag: '#d5b778', tagPunctuation: '#d5b778', attribute: '#bababa', key: '#c77dbb',
          yamlKey: '#cf8e6d', yamlValue: '#bcbec4', anchor: '#e8bf6a', annotation: '#b3ae60', heading: '#c77dbb', link: '#56a8f5', code: '#6aab73'
        },
        styles: { docComment: 'italic', constant: 'italic', heading: 'italic' }
      }
    }
  },
  'jetbrains-new-ui': {
    name: 'JetBrains New UI',
    family: 'JetBrains',
    light: {
      background: '#ebecf0', card: '#f7f8fa', foreground: '#000000', mutedForeground: '#6c707e', border: '#dfe1e5', input: '#c9ccd6',
      primary: '#3574f0', primaryForeground: '#ffffff', destructive: '#cc3645', valid: '#208a3c',
      terminal: {
        selection: '#d4e2ff'
      },
      editor: {
        background: '#ffffff', foreground: '#080808', selection: '#a6d2ff', lineHighlight: '#f5f8fe', lineNumber: '#aeb3c2',
        lineNumberActive: '#767a8a', cursor: '#000000',
        brackets: ['#080808', '#080808', '#080808', '#080808', '#080808', '#080808'],
        syntax: {
          keyword: '#0033b3', control: '#0033b3', string: '#067d17', escape: '#0037a6', regexp: '#264eff', number: '#1750eb', comment: '#8c8c8c',
          docComment: '#8c8c8c', type: '#000000', function: '#00627a', variable: '#000000', constant: '#871094', literal: '#0033b3',
          delimiter: '#080808', operator: '#080808', tag: '#0033b3', tagPunctuation: '#080808', attribute: '#174ad4', key: '#871094',
          yamlKey: '#0033b3', yamlValue: '#080808', anchor: '#0000e6', annotation: '#9e880d', heading: '#871094', link: '#006dcc', code: '#067d17'
        },
        styles: { comment: 'italic', docComment: 'italic', constant: 'italic', heading: 'italic' }
      }
    },
    dark: {
      background: '#2b2d30', foreground: '#dfe1e5', mutedForeground: '#868a91', border: '#393b40', input: '#4e5157', primary: '#3574f0',
      primaryForeground: '#ffffff', destructive: '#db5c5c', valid: '#5fad65',
      terminal: {
        selection: '#2e436e',
        ansi: ['#000000', '#f0524f', '#5c962c', '#a68a0d', '#3993d4', '#a771bf', '#00a3a3', '#808080', '#595959', '#ff4050', '#4fc414', '#e5bf00', '#1fb0ff', '#ed7eed', '#00e5e5', '#ffffff']
      },
      editor: {
        background: '#1e1f22', foreground: '#bcbec4', selection: '#214283', lineHighlight: '#26282e', lineNumber: '#4b5059',
        lineNumberActive: '#a1a3ab', cursor: '#ced0d6',
        brackets: ['#bcbec4', '#bcbec4', '#bcbec4', '#bcbec4', '#bcbec4', '#bcbec4'],
        syntax: {
          keyword: '#cf8e6d', control: '#cf8e6d', string: '#6aab73', escape: '#cf8e6d', regexp: '#42c3d4', number: '#2aacb8', comment: '#7a7e85',
          docComment: '#5f826b', type: '#bcbec4', function: '#56a8f5', variable: '#bcbec4', constant: '#c77dbb', literal: '#cf8e6d',
          delimiter: '#bcbec4', operator: '#bcbec4', tag: '#d5b778', tagPunctuation: '#d5b778', attribute: '#bababa', key: '#c77dbb',
          yamlKey: '#cf8e6d', yamlValue: '#bcbec4', anchor: '#e8bf6a', annotation: '#b3ae60', heading: '#c77dbb', link: '#56a8f5', code: '#6aab73'
        },
        styles: { docComment: 'italic', constant: 'italic', heading: 'italic' }
      }
    }
  },
  'jetbrains-classic': {
    name: 'JetBrains Classic',
    family: 'JetBrains',
    light: {
      background: '#ebebeb', card: '#f7f7f7', foreground: '#000000', mutedForeground: '#808080', border: '#d1d1d1', input: '#c4c4c4',
      primary: '#528cc7', primaryForeground: '#ffffff', destructive: '#ce0505', valid: '#067d17',
      editor: {
        background: '#ffffff', foreground: '#080808', selection: '#a6d2ff', lineHighlight: '#fcfaed', lineNumber: '#adadad', cursor: '#000000',
        brackets: ['#080808', '#080808', '#080808', '#080808', '#080808', '#080808'],
        syntax: {
          keyword: '#0033b3', control: '#0033b3', string: '#067d17', escape: '#0037a6', regexp: '#264eff', number: '#1750eb', comment: '#8c8c8c',
          docComment: '#8c8c8c', type: '#000000', function: '#00627a', variable: '#000000', constant: '#871094', literal: '#0033b3',
          delimiter: '#080808', operator: '#080808', tag: '#0033b3', tagPunctuation: '#080808', attribute: '#174ad4', key: '#871094',
          yamlKey: '#0033b3', yamlValue: '#080808', anchor: '#0000e6', annotation: '#9e880d', heading: '#871094', link: '#006dcc', code: '#067d17'
        },
        styles: { comment: 'italic', docComment: 'italic', constant: 'italic', heading: 'italic' }
      }
    },
    dark: {
      background: '#3c3f41', foreground: '#bbbbbb', mutedForeground: '#8c8c8c', border: '#515151', input: '#646464', primary: '#365880',
      destructive: '#ff6b68', valid: '#5c962c',
      terminal: {
        info: { background: '#3d6185', foreground: '#e8e8e8' },
        ansi: ['#000000', '#f0524f', '#5c962c', '#a68a0d', '#3993d4', '#a771bf', '#00a3a3', '#808080', '#595959', '#ff4050', '#4fc414', '#e5bf00', '#1fb0ff', '#ed7eed', '#00e5e5', '#ffffff']
      },
      editor: {
        background: '#2b2b2b', foreground: '#a9b7c6', selection: '#214283', lineHighlight: '#323232', lineNumber: '#606366',
        lineNumberActive: '#a4a3a3', cursor: '#bbbbbb',
        brackets: ['#a9b7c6', '#a9b7c6', '#a9b7c6', '#a9b7c6', '#a9b7c6', '#a9b7c6'],
        syntax: {
          keyword: '#cc7832', control: '#cc7832', string: '#6a8759', escape: '#cc7832', regexp: '#6897bb', number: '#6897bb', comment: '#808080',
          docComment: '#629755', type: '#a9b7c6', function: '#ffc66d', variable: '#a9b7c6', constant: '#9876aa', literal: '#cc7832',
          delimiter: '#a9b7c6', operator: '#a9b7c6', tag: '#e8bf6a', tagPunctuation: '#e8bf6a', attribute: '#bababa', key: '#9876aa',
          yamlKey: '#cc7832', yamlValue: '#a9b7c6', anchor: '#e8bf6a', annotation: '#bbb529', heading: '#9876aa', link: '#287bde', code: '#6a8759'
        },
        styles: { docComment: 'italic', constant: 'italic', heading: 'italic' }
      }
    }
  },
  'material-oceanic': {
    name: 'Material Oceanic',
    family: 'JetBrains',
    light: {
      background: '#eeeeee', card: '#ffffff', foreground: '#546e7a', mutedForeground: 'color-mix(in oklab, #94a7b0 65%, #546e7a)', border: '#d3e1e8',
      input: '#d2d4d5', primary: '#00bcd4', primaryForeground: '#1a1a1a', destructive: '#f76d47', valid: '#91b859',
      terminal: {
        cursor: '#00bcd4', selection: '#ccd7da',
        ansi: ['#546e7a', '#f76d47', '#91b859', '#e2931d', '#6182b8', '#945eb8', '#39adb5', '#90a4ae', '#90a4ae', '#f76d47', '#91b859', '#e2931d', '#6182b8', '#945eb8', '#39adb5', '#f8f8f0']
      },
      editor: {
        background: '#fafafa', foreground: '#90a4ae', selection: '#cceae7', lineHighlight: '#ecf0f1', lineNumber: '#cfd8dc',
        lineNumberActive: '#a7adb0', cursor: '#272727',
        brackets: ['#39adb5', '#39adb5', '#39adb5', '#39adb5', '#39adb5', '#39adb5'],
        syntax: {
          keyword: '#945eb8', control: '#945eb8', string: '#91b859', escape: '#90a4ae', regexp: '#91b859', number: '#f76d47', comment: '#aabfc9',
          docComment: '#aabfc9', type: '#e2931d', function: '#6182b8', variable: '#272727', constant: '#f76d47', literal: '#f76d47',
          delimiter: '#39adb5', operator: '#39adb5', tag: '#e53935', tagPunctuation: '#6dc2b8', attribute: '#e2931d', key: '#945eb8',
          yamlKey: '#e53935', yamlValue: '#39adb5', anchor: '#0000ff', annotation: '#6182b8', heading: '#91b859', link: '#6182b8', code: '#945eb8'
        },
        styles: { keyword: 'italic', control: 'italic', comment: 'italic', docComment: 'italic', literal: 'italic', attribute: 'italic', code: 'italic' }
      }
    },
    dark: {
      background: '#32424a', foreground: '#b0bec5', mutedForeground: 'color-mix(in oklab, #607d8b 65%, #b0bec5)', border: '#2a373e', input: '#415967',
      primary: '#009688', primaryForeground: '#ffffff', destructive: '#ff5370', valid: '#c3e88d',
      terminal: {
        cursor: '#009688', selection: '#546e7a',
        ansi: ['#2e3c43', '#ff5370', '#c3e88d', '#ffcb6b', '#82aaff', '#c792ea', '#89ddff', '#546e7a', '#546e7a', '#ff5370', '#c3e88d', '#ffcb6b', '#82aaff', '#c792ea', '#89ddff', '#f8f8f0']
      },
      editor: {
        background: '#263238', foreground: '#c3cee3', selection: '#314549', lineHighlight: '#1b2529', lineNumber: '#475f63',
        lineNumberActive: '#607d86', cursor: '#ffcc00',
        brackets: ['#89ddff', '#89ddff', '#89ddff', '#89ddff', '#89ddff', '#89ddff'],
        syntax: {
          keyword: '#c792ea', control: '#c792ea', string: '#c3e88d', escape: '#89ddff', regexp: '#c3e88d', number: '#f78c6c', comment: '#546e7a',
          docComment: '#546e7a', type: '#ffcb6b', function: '#82aaff', variable: '#eeffe3', constant: '#f78c6c', literal: '#f78c6c',
          delimiter: '#89ddff', operator: '#89ddff', tag: '#f07178', tagPunctuation: '#89ddff', attribute: '#ffcb6b', key: '#c792ea',
          yamlKey: '#f07178', yamlValue: '#89ddff', anchor: '#e8bf6a', annotation: '#82aaff', heading: '#c3e88d', link: '#82aaff', code: '#c792ea'
        },
        styles: { keyword: 'italic', control: 'italic', comment: 'italic', docComment: 'italic', literal: 'italic', attribute: 'italic', code: 'italic' }
      }
    }
  },
  'material-darker': {
    name: 'Material Darker',
    family: 'JetBrains',
    light: {
      background: '#eeeeee', card: '#ffffff', foreground: '#546e7a', mutedForeground: 'color-mix(in oklab, #94a7b0 65%, #546e7a)', border: '#d3e1e8',
      input: '#d2d4d5', primary: '#00bcd4', primaryForeground: '#1a1a1a', destructive: '#f76d47', valid: '#91b859',
      terminal: {
        cursor: '#00bcd4', selection: '#ccd7da',
        ansi: ['#546e7a', '#f76d47', '#91b859', '#e2931d', '#6182b8', '#945eb8', '#39adb5', '#90a4ae', '#90a4ae', '#f76d47', '#91b859', '#e2931d', '#6182b8', '#945eb8', '#39adb5', '#f8f8f0']
      },
      editor: {
        background: '#fafafa', foreground: '#90a4ae', selection: '#cceae7', lineHighlight: '#ecf0f1', lineNumber: '#cfd8dc',
        lineNumberActive: '#a7adb0', cursor: '#272727',
        brackets: ['#39adb5', '#39adb5', '#39adb5', '#39adb5', '#39adb5', '#39adb5'],
        syntax: {
          keyword: '#945eb8', control: '#945eb8', string: '#91b859', escape: '#90a4ae', regexp: '#91b859', number: '#f76d47', comment: '#aabfc9',
          docComment: '#aabfc9', type: '#e2931d', function: '#6182b8', variable: '#272727', constant: '#f76d47', literal: '#f76d47',
          delimiter: '#39adb5', operator: '#39adb5', tag: '#e53935', tagPunctuation: '#6dc2b8', attribute: '#e2931d', key: '#945eb8',
          yamlKey: '#e53935', yamlValue: '#39adb5', anchor: '#0000ff', annotation: '#6182b8', heading: '#91b859', link: '#6182b8', code: '#945eb8'
        },
        styles: { keyword: 'italic', control: 'italic', comment: 'italic', docComment: 'italic', literal: 'italic', attribute: 'italic', code: 'italic' }
      }
    },
    dark: {
      background: '#292929', foreground: '#b0bec5', mutedForeground: 'color-mix(in oklab, #727272 65%, #b0bec5)',
      border: 'color-mix(in oklab, #b0bec5 14%, #292929)', input: '#474747', primary: '#ff9800', primaryForeground: '#1a1a1a', destructive: '#ff5370',
      valid: '#c3e88d',
      terminal: {
        cursor: '#ff9800', selection: '#404040',
        ansi: ['#2a2a2a', '#ff5370', '#c3e88d', '#ffcb6b', '#82aaff', '#c792ea', '#89ddff', '#616161', '#616161', '#ff5370', '#c3e88d', '#ffcb6b', '#82aaff', '#c792ea', '#89ddff', '#f8f8f0']
      },
      editor: {
        background: '#212121', foreground: '#eeffff', selection: '#353535', lineHighlight: '#181818', lineNumber: '#424242',
        lineNumberActive: '#616161', cursor: '#ffcc00',
        brackets: ['#89ddff', '#89ddff', '#89ddff', '#89ddff', '#89ddff', '#89ddff'],
        syntax: {
          keyword: '#c792ea', control: '#c792ea', string: '#c3e88d', escape: '#89ddff', regexp: '#c3e88d', number: '#f78c6c', comment: '#616161',
          docComment: '#616161', type: '#ffcb6b', function: '#82aaff', variable: '#eeffff', constant: '#f78c6c', literal: '#f78c6c',
          delimiter: '#89ddff', operator: '#89ddff', tag: '#f07178', tagPunctuation: '#89ddff', attribute: '#ffcb6b', key: '#c792ea',
          yamlKey: '#f07178', yamlValue: '#89ddff', anchor: '#e8bf6a', annotation: '#82aaff', heading: '#c3e88d', link: '#f07178', code: '#c792ea'
        },
        styles: { keyword: 'italic', control: 'italic', comment: 'italic', docComment: 'italic', literal: 'italic', attribute: 'italic', code: 'italic' }
      }
    }
  },
  'material-palenight': {
    name: 'Material Palenight',
    family: 'JetBrains',
    light: {
      background: '#eeeeee', card: '#ffffff', foreground: '#546e7a', mutedForeground: 'color-mix(in oklab, #94a7b0 65%, #546e7a)', border: '#d3e1e8',
      input: '#d2d4d5', primary: '#00bcd4', primaryForeground: '#1a1a1a', destructive: '#f76d47', valid: '#91b859',
      terminal: {
        cursor: '#00bcd4', selection: '#ccd7da',
        ansi: ['#546e7a', '#f76d47', '#91b859', '#e2931d', '#6182b8', '#945eb8', '#39adb5', '#90a4ae', '#90a4ae', '#f76d47', '#91b859', '#e2931d', '#6182b8', '#945eb8', '#39adb5', '#f8f8f0']
      },
      editor: {
        background: '#fafafa', foreground: '#90a4ae', selection: '#cceae7', lineHighlight: '#ecf0f1', lineNumber: '#cfd8dc',
        lineNumberActive: '#a7adb0', cursor: '#272727',
        brackets: ['#39adb5', '#39adb5', '#39adb5', '#39adb5', '#39adb5', '#39adb5'],
        syntax: {
          keyword: '#945eb8', control: '#945eb8', string: '#91b859', escape: '#90a4ae', regexp: '#91b859', number: '#f76d47', comment: '#aabfc9',
          docComment: '#aabfc9', type: '#e2931d', function: '#6182b8', variable: '#272727', constant: '#f76d47', literal: '#f76d47',
          delimiter: '#39adb5', operator: '#39adb5', tag: '#e53935', tagPunctuation: '#6dc2b8', attribute: '#e2931d', key: '#945eb8',
          yamlKey: '#e53935', yamlValue: '#39adb5', anchor: '#0000ff', annotation: '#6182b8', heading: '#91b859', link: '#6182b8', code: '#945eb8'
        },
        styles: { keyword: 'italic', control: 'italic', comment: 'italic', docComment: 'italic', literal: 'italic', attribute: 'italic', code: 'italic' }
      }
    },
    dark: {
      background: '#34324a', foreground: '#a6accd', mutedForeground: 'color-mix(in oklab, #676e95 65%, #a6accd)', border: '#2b2a3e', input: '#515772',
      primary: '#ab47bc', destructive: '#ff5370', valid: '#c3e88d',
      terminal: {
        cursor: '#ab47bc', selection: '#444267',
        ansi: ['#303348', '#ff5370', '#c3e88d', '#ffcb6b', '#82aaff', '#c792ea', '#89ddff', '#676e95', '#676e95', '#ff5370', '#c3e88d', '#ffcb6b', '#82aaff', '#c792ea', '#89ddff', '#f8f8f0']
      },
      editor: {
        background: '#292d3e', foreground: '#959dcb', selection: '#424865', lineHighlight: '#232235', lineNumber: '#4c5374',
        lineNumberActive: '#676e95', cursor: '#ffcc00',
        brackets: ['#89ddff', '#89ddff', '#89ddff', '#89ddff', '#89ddff', '#89ddff'],
        syntax: {
          keyword: '#c792ea', control: '#c792ea', string: '#c3e88d', escape: '#89ddff', regexp: '#c3e88d', number: '#f78c6c', comment: '#676e95',
          docComment: '#676e95', type: '#ffcb6b', function: '#82aaff', variable: '#eeffe3', constant: '#f78c6c', literal: '#f78c6c',
          delimiter: '#89ddff', operator: '#89ddff', tag: '#f07178', tagPunctuation: '#89ddff', attribute: '#ffcb6b', key: '#c792ea',
          yamlKey: '#f07178', yamlValue: '#89ddff', anchor: '#e8bf6a', annotation: '#82aaff', heading: '#c3e88d', link: '#82aaff', code: '#c792ea'
        },
        styles: { keyword: 'italic', control: 'italic', comment: 'italic', docComment: 'italic', literal: 'italic', attribute: 'italic', code: 'italic' }
      }
    }
  },
  'material-deep-ocean': {
    name: 'Material Deep Ocean',
    family: 'JetBrains',
    light: {
      background: '#eeeeee', card: '#ffffff', foreground: '#546e7a', mutedForeground: 'color-mix(in oklab, #94a7b0 65%, #546e7a)', border: '#d3e1e8',
      input: '#d2d4d5', primary: '#00bcd4', primaryForeground: '#1a1a1a', destructive: '#f76d47', valid: '#91b859',
      terminal: {
        cursor: '#00bcd4', selection: '#ccd7da',
        ansi: ['#546e7a', '#f76d47', '#91b859', '#e2931d', '#6182b8', '#945eb8', '#39adb5', '#90a4ae', '#90a4ae', '#f76d47', '#91b859', '#e2931d', '#6182b8', '#945eb8', '#39adb5', '#f8f8f0']
      },
      editor: {
        background: '#fafafa', foreground: '#90a4ae', selection: '#cceae7', lineHighlight: '#ecf0f1', lineNumber: '#cfd8dc',
        lineNumberActive: '#a7adb0', cursor: '#272727',
        brackets: ['#39adb5', '#39adb5', '#39adb5', '#39adb5', '#39adb5', '#39adb5'],
        syntax: {
          keyword: '#945eb8', control: '#945eb8', string: '#91b859', escape: '#90a4ae', regexp: '#91b859', number: '#f76d47', comment: '#aabfc9',
          docComment: '#aabfc9', type: '#e2931d', function: '#6182b8', variable: '#272727', constant: '#f76d47', literal: '#f76d47',
          delimiter: '#39adb5', operator: '#39adb5', tag: '#e53935', tagPunctuation: '#6dc2b8', attribute: '#e2931d', key: '#945eb8',
          yamlKey: '#e53935', yamlValue: '#39adb5', anchor: '#0000ff', annotation: '#6182b8', heading: '#91b859', link: '#6182b8', code: '#945eb8'
        },
        styles: { keyword: 'italic', control: 'italic', comment: 'italic', docComment: 'italic', literal: 'italic', attribute: 'italic', code: 'italic' }
      }
    },
    dark: {
      background: 'color-mix(in oklab, #0f111a 90%, #8f93a2)', foreground: '#8f93a2', mutedForeground: 'color-mix(in oklab, #4b526d 65%, #8f93a2)',
      border: 'color-mix(in oklab, #8f93a2 14%, color-mix(in oklab, #0f111a 90%, #8f93a2))', input: '#464b5d', primary: '#84ffff',
      primaryForeground: '#090b10', destructive: '#ff5370', valid: '#c3e88d',
      terminal: {
        cursor: '#84ffff', selection: '#222533',
        ansi: ['#191a21', '#ff5370', '#c3e88d', '#ffcb6b', '#82aaff', '#c792ea', '#89ddff', '#717cb4', '#717cb4', '#ff5370', '#c3e88d', '#ffcb6b', '#82aaff', '#c792ea', '#89ddff', '#f8f8f0']
      },
      editor: {
        background: '#0f111a', foreground: '#c3cee3', selection: '#3b3f51', lineHighlight: '#1b2529', lineNumber: '#475f63',
        lineNumberActive: '#525975', cursor: '#ffcc00',
        brackets: ['#89ddff', '#89ddff', '#89ddff', '#89ddff', '#89ddff', '#89ddff'],
        syntax: {
          keyword: '#c792ea', control: '#c792ea', string: '#c3e88d', escape: '#89ddff', regexp: '#c3e88d', number: '#f78c6c', comment: '#717cb4',
          docComment: '#717cb4', type: '#ffcb6b', function: '#82aaff', variable: '#eeffe3', constant: '#f78c6c', literal: '#f78c6c',
          delimiter: '#89ddff', operator: '#89ddff', tag: '#f07178', tagPunctuation: '#89ddff', attribute: '#ffcb6b', key: '#c792ea',
          yamlKey: '#f07178', yamlValue: '#89ddff', anchor: '#e8bf6a', annotation: '#82aaff', heading: '#c3e88d', link: '#82aaff', code: '#c792ea'
        },
        styles: { keyword: 'italic', control: 'italic', comment: 'italic', docComment: 'italic', literal: 'italic', attribute: 'italic', code: 'italic' }
      }
    }
  },
  'atom-one': {
    name: 'Atom One',
    family: 'JetBrains',
    light: {
      background: '#eaeaeb', card: '#f4f4f4', foreground: '#232324', mutedForeground: 'color-mix(in oklab, #7f7f7f 65%, #232324)', border: '#dbdbdc',
      input: '#b8b8b9', primary: '#5d70e7', primaryForeground: '#ffffff', destructive: '#e4564a', valid: '#50a14e',
      terminal: {
        cursor: '#5d70e7', selection: '#d6e1f1',
        ansi: ['#232324', '#e4564a', '#50a14e', '#c18401', '#4078f2', '#a626a4', '#986801', '#a0a1a7', '#a0a1a7', '#e4564a', '#50a14e', '#c18401', '#4078f2', '#a626a4', '#986801', '#f8f8f0']
      },
      editor: {
        background: '#fafafa', foreground: '#383a42', selection: '#e5e5e6', lineHighlight: '#f2f2f2', lineNumber: '#9d9d9f',
        lineNumberActive: '#0b216f', cursor: '#557ecf',
        brackets: ['#383a42', '#383a42', '#383a42', '#383a42', '#383a42', '#383a42'],
        syntax: {
          keyword: '#a626a4', control: '#a626a4', string: '#50a14e', escape: '#50a14e', regexp: '#50a14e', number: '#986801', comment: '#a0a1a7',
          docComment: '#a0a1a7', type: '#c18401', function: '#4078f2', variable: '#986801', constant: '#986801', literal: '#986801',
          delimiter: '#383a42', operator: '#4078f2', tag: '#e4564a', tagPunctuation: '#383a42', attribute: '#c18401', key: '#a626a4',
          yamlKey: '#e4564a', yamlValue: '#383a42', anchor: '#252b39', annotation: '#4078f2', heading: '#50a14e', link: '#4078f2', code: '#a626a4'
        },
        styles: { keyword: 'italic', control: 'italic', comment: 'italic', docComment: 'italic', attribute: 'italic', code: 'italic' }
      }
    },
    dark: {
      background: '#2f333d', foreground: '#979fad', mutedForeground: 'color-mix(in oklab, #979fad 65%, #979fad)', border: '#282c34', input: '#6b727d',
      primary: '#2979ff', primaryForeground: '#ffffff', destructive: '#e06c75', valid: '#98c379',
      terminal: {
        cursor: '#2979ff', selection: '#4d515d',
        ansi: ['#353b45', '#e06c75', '#98c379', '#e5c17c', '#61aeef', '#c679dd', '#d19a66', '#59626f', '#59626f', '#e06c75', '#98c379', '#e5c17c', '#61aeef', '#c679dd', '#d19a66', '#f8f8f0']
      },
      editor: {
        background: '#282c34', foreground: '#abb2bf', selection: '#3e4451', lineHighlight: '#2c323c', lineNumber: '#636d83',
        lineNumberActive: '#c6c6c6', cursor: '#557ecf',
        brackets: ['#a6b2c0', '#a6b2c0', '#a6b2c0', '#a6b2c0', '#a6b2c0', '#a6b2c0'],
        syntax: {
          keyword: '#c679dd', control: '#c679dd', string: '#98c379', escape: '#98c379', regexp: '#98c379', number: '#d19a66', comment: '#59626f',
          docComment: '#59626f', type: '#e5c17c', function: '#61aeef', variable: '#d19a66', constant: '#d19a66', literal: '#d19a66',
          delimiter: '#a6b2c0', operator: '#61afef', tag: '#f07178', tagPunctuation: '#abb2bf', attribute: '#e5c17c', key: '#c679dd',
          yamlKey: '#f07178', yamlValue: '#abb2bf', anchor: '#c3d3de', annotation: '#61aeef', heading: '#98c379', link: '#61aeef', code: '#c679dd'
        },
        styles: { keyword: 'italic', control: 'italic', comment: 'italic', docComment: 'italic', attribute: 'italic', code: 'italic' }
      }
    }
  },
  'github': {
    name: 'GitHub',
    family: 'JetBrains',
    light: {
      background: 'color-mix(in oklab, #ffffff 93%, #5b6168)', card: '#f7f8fa', foreground: '#5b6168',
      mutedForeground: 'color-mix(in oklab, #292d31 65%, #5b6168)', border: '#dfe1e4', input: '#9ba0a3', primary: '#79cb60',
      primaryForeground: '#1a1a1a', destructive: '#d73a49', valid: '#22863a',
      terminal: {
        cursor: '#79cb60', selection: '#c6e5ff',
        ansi: ['#24292e', '#d73a49', '#22863a', '#b08800', '#032f62', '#6f42c1', '#005cc5', '#6a737d', '#6a737d', '#d73a49', '#22863a', '#b08800', '#032f62', '#6f42c1', '#005cc5', '#ffffff']
      },
      editor: {
        background: '#ffffff', foreground: '#24292e', selection: '#cce5ff', lineHighlight: '#eeeeee', lineNumber: '#aaaaaa',
        lineNumberActive: '#1b1f23', cursor: '#24292e',
        brackets: ['#24292e', '#24292e', '#24292e', '#24292e', '#24292e', '#24292e'],
        syntax: {
          keyword: '#d73a49', control: '#d73a49', string: '#032f62', escape: '#005cc5', regexp: '#032f62', number: '#005cc5', comment: '#6a737d',
          docComment: '#6a737d', type: '#6f42c1', function: '#6f42c1', variable: '#005cc5', constant: '#005cc5', literal: '#d73a49',
          delimiter: '#24292e', operator: '#d73a49', tag: '#22863a', tagPunctuation: '#24292e', attribute: '#6f42c1', key: '#005cc5',
          yamlKey: '#005cc5', yamlValue: '#032f62', anchor: '#24292e', annotation: '#d73a49', heading: '#005cc5', link: '#005cc5', code: '#24292e'
        },
        styles: { docComment: 'italic', heading: 'bold' }
      }
    },
    dark: {
      background: '#2f363d', foreground: '#e1e4e8', mutedForeground: 'color-mix(in oklab, #959da5 65%, #e1e4e8)', border: '#1b1f23', input: '#6a737d',
      primary: '#f9826c', primaryForeground: '#1e2428', destructive: '#f97583', valid: '#85e89d',
      terminal: {
        cursor: '#f9826c', selection: '#3392ff',
        ansi: ['#e1e4e8', '#f97583', '#85e89d', '#ffea7f', '#79b8ff', '#b392f0', '#c8e1ff', '#959da5', '#2f363d', '#f97583', '#85e89d', '#ffea7f', '#79b8ff', '#b392f0', '#c8e1ff', '#e1e4e8']
      },
      editor: {
        background: '#24292e', foreground: '#d1d5da', selection: '#22374b', lineHighlight: '#2b3036', lineNumber: '#444d56',
        lineNumberActive: '#e1e4e8', cursor: '#c8e1ff',
        brackets: ['#d1d5da', '#d1d5da', '#d1d5da', '#d1d5da', '#d1d5da', '#d1d5da'],
        syntax: {
          keyword: '#f97583', control: '#f97583', string: '#9ecbff', escape: '#9ecbff', regexp: '#9ecbff', number: '#79b8ff', comment: '#959da5',
          docComment: '#959da5', type: '#b392f0', function: '#b392f0', variable: '#79b8ff', constant: '#79b8ff', literal: '#f97583',
          delimiter: '#d1d5da', operator: '#f97583', tag: '#85e89d', tagPunctuation: '#e1e4e8', attribute: '#b392f0', key: '#79b8ff',
          yamlKey: '#79b8ff', yamlValue: '#9ecbff', anchor: '#d1d5da', annotation: '#f97583', heading: '#79b8ff', link: '#9ecbff', code: '#d1d5da'
        },
        styles: { docComment: 'italic', heading: 'bold' }
      }
    }
  },
  'solarized': {
    name: 'Solarized',
    family: 'JetBrains',
    light: {
      background: '#eee8d5', card: '#fdf6e3', foreground: '#586e75', mutedForeground: 'color-mix(in oklab, #93a1a1 65%, #586e75)', border: '#edead9',
      input: '#c9ccc3', primary: '#d33682', destructive: '#dc322f', valid: '#859900',
      terminal: {
        cursor: '#d33682', selection: '#e8dcb6',
        ansi: ['#586e75', '#dc322f', '#859900', '#b58900', '#268bd2', '#d13681', '#2aa198', '#657b83', '#586e75', '#dc322f', '#859900', '#b58900', '#268bd2', '#d13681', '#2aa198', '#586e75']
      },
      editor: {
        background: '#fdf6e3', foreground: '#657b83', selection: '#e2dccb', lineHighlight: '#eee8d5', lineNumber: '#567983',
        lineNumberActive: '#002b36', cursor: '#657b83',
        brackets: ['#657b83', '#657b83', '#657b83', '#657b83', '#657b83', '#657b83'],
        syntax: {
          keyword: '#859900', control: '#859900', string: '#2aa198', escape: '#2aa198', regexp: '#2aa198', number: '#d33682', comment: '#93a1a1',
          docComment: '#93a1a1', type: '#cb4b16', function: '#b58900', variable: '#268bd2', constant: '#cb4b16', literal: '#859900',
          delimiter: '#657b83', operator: '#657b83', tag: '#268bd2', tagPunctuation: '#657b83', attribute: '#b58900', key: '#268bd2',
          yamlKey: '#b58900', yamlValue: '#657b83', anchor: '#268bd2', annotation: '#6c71c4', heading: '#cb4b16', link: '#268bd2', code: '#2aa198'
        },
        styles: { comment: 'italic', docComment: 'italic', annotation: 'bold' }
      }
    },
    dark: {
      background: '#003745', foreground: '#839496', mutedForeground: 'color-mix(in oklab, #586e75 65%, #839496)',
      border: 'color-mix(in oklab, #839496 14%, #003745)', input: '#2e5861', primary: '#d33682', destructive: '#dc322f', valid: '#859900',
      terminal: {
        cursor: '#d33682',
        ansi: ['#93a1a1', '#dc322f', '#859900', '#b58900', '#268bd2', '#d13681', '#2aa198', '#657b83', '#586e75', '#dc322f', '#859900', '#b58900', '#268bd2', '#d13681', '#2aa198', '#93a1a1']
      },
      editor: {
        background: '#002b36', foreground: '#93a1a1', selection: '#2e4c52', lineHighlight: '#073642', lineNumber: '#839496',
        lineNumberActive: '#ffffff', cursor: '#d30102',
        brackets: ['#93a1a1', '#93a1a1', '#93a1a1', '#93a1a1', '#93a1a1', '#93a1a1'],
        syntax: {
          keyword: '#859900', control: '#859900', string: '#2aa198', escape: '#2aa198', regexp: '#2aa198', number: '#d33682', comment: '#657b83',
          docComment: '#657b83', type: '#cb4b16', function: '#b58900', variable: '#268bd2', constant: '#cb4b16', literal: '#859900',
          delimiter: '#93a1a1', operator: '#93a1a1', tag: '#268bd2', tagPunctuation: '#586e75', attribute: '#b58900', key: '#268bd2',
          yamlKey: '#b58900', yamlValue: '#93a1a1', anchor: '#268bd2', annotation: '#6c71c4', heading: '#cb4b16', link: '#268bd2', code: '#2aa198'
        },
        styles: { comment: 'italic', docComment: 'italic', annotation: 'bold' }
      }
    }
  },
  'owl': {
    name: 'Owl',
    family: 'JetBrains',
    light: {
      background: '#f0f0f0', card: '#fbfbfb', foreground: '#403f53', mutedForeground: 'color-mix(in oklab, #90a7b2 65%, #403f53)', border: '#d9d9d9',
      input: '#93a1a1', primary: '#2aa298', primaryForeground: '#ffffff', destructive: '#de3d3b', valid: '#08916a',
      terminal: {
        ansi: ['#403f53', '#de3d3b', '#08916a', '#daaa01', '#288ed7', '#d6438a', '#2aa298', '#989fb1', '#989fb1', '#de3d3b', '#08916a', '#daaa01', '#288ed7', '#d6438a', '#2aa298', '#f8f8f0']
      },
      editor: {
        background: '#fbfbfb', selection: '#d3e8f8', lineHighlight: '#f0f0f0', lineNumber: '#90a7b2',
        brackets: ['#403f53', '#403f53', '#403f53', '#403f53', '#403f53', '#403f53'],
        syntax: {
          keyword: '#994cc3', control: '#994cc3', string: '#c96765', escape: '#c96765', regexp: '#5ca7e4', number: '#aa0982', comment: '#989fb1',
          docComment: '#989fb1', type: '#111111', function: '#4876d6', variable: '#4876d6', constant: '#aa0982', literal: '#bc5454',
          delimiter: '#403f53', operator: '#994cc3', tag: '#994cc3', tagPunctuation: '#403f53', attribute: '#4876d6', key: '#0c969b',
          yamlKey: '#ff6363', yamlValue: '#403f53', anchor: '#403f53', annotation: '#4876d6', heading: '#4876d6', link: '#4876d6', code: '#994cc3'
        },
        styles: { comment: 'italic', docComment: 'italic', attribute: 'italic', code: 'italic' }
      }
    },
    dark: {
      background: '#0b2942', foreground: '#d6deeb', mutedForeground: 'color-mix(in oklab, #5f7e97 65%, #d6deeb)',
      border: 'color-mix(in oklab, #d6deeb 14%, #0b2942)', input: '#697098', primary: '#7e57c2', destructive: '#ef5350', valid: '#addb67',
      terminal: {
        selection: '#084d81',
        ansi: ['#0b253a', '#ef5350', '#addb67', '#ffcb8b', '#82aaff', '#c792ea', '#7fdbca', '#637777', '#637777', '#ef5350', '#addb67', '#ffcb8b', '#82aaff', '#c792ea', '#7fdbca', '#f8f8f0']
      },
      editor: {
        background: '#011627', selection: '#4373c2', lineHighlight: '#232235', lineNumber: '#4b6479', lineNumberActive: '#c5e4fd',
        brackets: ['#d6deeb', '#d6deeb', '#d6deeb', '#d6deeb', '#d6deeb', '#d6deeb'],
        syntax: {
          keyword: '#c792ea', control: '#c792ea', string: '#ecc48d', escape: '#ecc48d', regexp: '#5ca7e4', number: '#f78c6c', comment: '#637777',
          docComment: '#637777', type: '#ffcb8b', function: '#82aaff', variable: '#addb67', constant: '#82aaff', literal: '#ff5874',
          delimiter: '#d6deeb', operator: '#c792ea', tag: '#7fdbca', tagPunctuation: '#d6deeb', attribute: '#addb67', key: '#7fdbca',
          yamlKey: '#ff6363', yamlValue: '#d6deeb', anchor: '#d6deeb', annotation: '#82aaff', heading: '#82aaff', link: '#82aaff', code: '#c792ea'
        },
        styles: { comment: 'italic', docComment: 'italic', attribute: 'italic', code: 'italic' }
      }
    }
  },
  'horizon': {
    name: 'Horizon',
    family: 'JetBrains',
    light: {
      background: 'color-mix(in oklab, #fdf0ed 93%, #16161c)', card: '#fdf0ed', foreground: '#16161c',
      mutedForeground: 'color-mix(in oklab, #af5427 65%, #16161c)', border: '#f9cbbe', input: '#f9cec3', primary: '#e84a72',
      primaryForeground: '#ffffff', destructive: '#d8415a', valid: '#5a9438',
      terminal: {
        cursor: '#e84a72',
        ansi: ['#16161c', '#d8415a', '#5a9438', '#9c6d16', '#388c94', '#a342d7', '#f9c199', '#988d90', '#988d90', '#d8415a', '#5a9438', '#9c6d16', '#388c94', '#a342d7', '#f9c199', '#16161c']
      },
      editor: {
        background: '#fdf0ed', selection: '#f9cbbe', lineHighlight: '#fadad1', lineNumber: '#988d90', lineNumberActive: '#af5427', cursor: '#16161c',
        brackets: ['#1a1c23', '#1a1c23', '#1a1c23', '#1a1c23', '#1a1c23', '#1a1c23'],
        syntax: {
          keyword: '#a342d7', control: '#a342d7', string: '#5a9438', escape: '#5a9438', regexp: '#5a9438', number: '#ae4b04', comment: '#988d90',
          docComment: '#988d90', type: '#9c6d16', function: '#388c94', variable: '#9c6d16', constant: '#ae4b04', literal: '#a342d7',
          delimiter: '#1a1c23', operator: '#1a1c23', tag: '#d8415a', tagPunctuation: '#1a1c23', attribute: '#ae4b04', key: '#e84a72',
          yamlKey: '#a342d7', yamlValue: '#c28669', anchor: '#388c94', annotation: '#9c6d16', heading: '#1eb980', link: '#1eaeae', code: '#1a1c23'
        },
        styles: { keyword: 'italic', control: 'italic', comment: 'italic', docComment: 'italic', literal: 'italic', attribute: 'italic', yamlKey: 'italic', code: 'italic' }
      }
    },
    dark: {
      background: '#2e303e', foreground: '#a9a9a9', mutedForeground: 'color-mix(in oklab, #6b708d 65%, #a9a9a9)', border: '#3d4161', input: '#424557',
      primary: '#fe5e78', primaryForeground: '#ffffff', destructive: '#ff6188', valid: '#9ad479',
      terminal: {
        cursor: '#fe5e78', selection: '#424557',
        ansi: ['#2e303e', '#ff6188', '#9ad479', '#ffd586', '#25afbc', '#b877db', '#f9c199', '#4c4d52', '#4c4d52', '#ff6188', '#9ad479', '#ffd586', '#25afbc', '#b877db', '#f9c199', '#d5d8da']
      },
      editor: {
        background: '#1c1e26', foreground: '#d5d8da', selection: '#2e303e', lineHighlight: '#232530', lineNumber: '#424557',
        lineNumberActive: '#c1c0c0', cursor: '#d5d8da',
        brackets: ['#a9b7c6', '#a9b7c6', '#a9b7c6', '#a9b7c6', '#a9b7c6', '#a9b7c6'],
        syntax: {
          keyword: '#b877db', control: '#b877db', string: '#9ad479', escape: '#9ad479', regexp: '#9ad479', number: '#f09383', comment: '#4c4d52',
          docComment: '#4c4d52', type: '#ffd586', function: '#25afbc', variable: '#ffd586', constant: '#f09383', literal: '#b877db',
          delimiter: '#a9b7c6', operator: '#a9b7c6', tag: '#ff6188', tagPunctuation: '#a9b7c6', attribute: '#f09383', key: '#fe5e78',
          yamlKey: '#b877db', yamlValue: '#fac29a', anchor: '#25afbc', annotation: '#ffd586', heading: '#27d796', link: '#25b2bc', code: '#a9b7c6'
        },
        styles: { keyword: 'italic', control: 'italic', comment: 'italic', docComment: 'italic', literal: 'italic', attribute: 'italic', yamlKey: 'italic', code: 'italic' }
      }
    }
  },
  'prism': {
    name: 'Prism',
    family: 'JetBrains',
    light: {
      background: '#f0eef2', card: '#fafafa', foreground: '#1a1c23', mutedForeground: 'color-mix(in oklab, #9d9d9d 65%, #1a1c23)', border: '#d8d6dc',
      input: '#9d9d9d', primary: '#6366f1', destructive: '#d7263d', valid: '#00a67e',
      terminal: {
        cursor: '#6366f1',
        ansi: ['#1a1c23', '#d7263d', '#00a67e', '#f59e0b', '#2196f3', '#8338ec', '#f59e0b', '#9d9d9d', '#9d9d9d', '#d7263d', '#00a67e', '#f59e0b', '#2196f3', '#8338ec', '#f59e0b', '#29263c']
      },
      editor: {
        background: '#fafafa', foreground: '#29263c', selection: '#e0d6eb', lineHighlight: '#f0eef2', lineNumber: '#9d9d9d',
        lineNumberActive: '#9d9d9d', cursor: '#29263c',
        brackets: ['#1a1c23', '#1a1c23', '#1a1c23', '#1a1c23', '#1a1c23', '#1a1c23'],
        syntax: {
          keyword: '#8338ec', control: '#8338ec', string: '#00a67e', escape: '#00a67e', regexp: '#00a67e', number: '#00a67e', comment: '#9d9d9d',
          docComment: '#9d9d9d', type: '#f59e0b', function: '#2196f3', variable: '#29263c', constant: '#c026d3', literal: '#8338ec',
          delimiter: '#1a1c23', operator: '#1a1c23', tag: '#d7263d', tagPunctuation: '#1a1c23', attribute: '#f59e0b', key: '#c026d3',
          yamlKey: '#8338ec', yamlValue: '#c026d3', anchor: '#2196f3', annotation: '#00a67e', heading: '#00a67e', link: '#2196f3', code: '#1a1c23'
        },
        styles: { keyword: 'italic', control: 'italic', comment: 'italic', docComment: 'italic', literal: 'italic', attribute: 'italic', yamlKey: 'italic', code: 'italic' }
      }
    },
    dark: {
      background: '#1a1c29', foreground: '#a6accd', mutedForeground: 'color-mix(in oklab, #6d6d6d 65%, #a6accd)', border: '#29263c', input: '#464b5d',
      primary: '#a277ff', primaryForeground: '#ffffff', destructive: '#ff6767', valid: '#61ffca',
      terminal: {
        selection: '#3d375e',
        ansi: ['#1a1c29', '#ff6767', '#61ffca', '#ffca85', '#82e2ff', '#a277ff', '#ffca85', '#6d6d6d', '#6d6d6d', '#ff6767', '#61ffca', '#ffca85', '#82e2ff', '#a277ff', '#ffca85', '#ffffff']
      },
      editor: {
        background: '#0f111a', foreground: '#ffffff', selection: '#1d2130', lineHighlight: '#131520', lineNumber: '#6d6d6d',
        brackets: ['#ffffff', '#ffffff', '#ffffff', '#ffffff', '#ffffff', '#ffffff'],
        syntax: {
          keyword: '#a277ff', control: '#a277ff', string: '#61ffca', escape: '#61ffca', regexp: '#61ffca', number: '#61ffca', comment: '#6d6d6d',
          docComment: '#6d6d6d', type: '#ffca85', function: '#82e2ff', variable: '#ffffff', constant: '#f694ff', literal: '#a277ff',
          delimiter: '#ffffff', operator: '#ffffff', tag: '#ff6767', tagPunctuation: '#ffffff', attribute: '#f78c6c', key: '#f694ff',
          yamlKey: '#a277ff', yamlValue: '#f694ff', anchor: '#82e2ff', annotation: '#61ffca', heading: '#61ffca', link: '#82e2ff', code: '#82e2ff'
        },
        styles: { keyword: 'italic', control: 'italic', comment: 'italic', docComment: 'italic', literal: 'italic', attribute: 'italic', yamlKey: 'italic', code: 'italic' }
      }
    }
  },
  'dracula': {
    name: 'Dracula',
    family: 'JetBrains',
    dark: {
      background: '#393c4b', foreground: '#f8f8f2', mutedForeground: 'color-mix(in oklab, #6272a4 65%, #f8f8f2)', border: '#21222c', input: '#6272a4',
      primary: '#ff79c5', primaryForeground: '#191a21', destructive: '#f780bf', valid: '#8aff80',
      terminal: {
        cursor: '#ff79c5', selection: '#44475a',
        ansi: ['#262626', '#f780bf', '#8aff80', '#f89580', '#80ffea', '#9580ff', '#80ffea', '#6272a4', '#6272a4', '#f780bf', '#8aff80', '#f89580', '#80ffea', '#9580ff', '#80ffea', '#f8f8f2']
      },
      editor: {
        background: '#282a36', selection: '#666b87', lineHighlight: '#44475a', lineNumber: '#666879', lineNumberActive: '#a4a3a3', cursor: '#cccccc',
        brackets: ['#f8f8f2', '#f8f8f2', '#f8f8f2', '#f8f8f2', '#f8f8f2', '#f8f8f2'],
        syntax: {
          keyword: '#f780bf', control: '#f780bf', string: '#feff80', escape: '#f89580', regexp: '#feff80', number: '#9580ff', comment: '#6272a4',
          docComment: '#6272a4', type: '#78dce8', function: '#8aff80', variable: '#f8f8f2', constant: '#9580ff', literal: '#9580ff',
          delimiter: '#f8f8f2', operator: '#f780bf', tag: '#f780bf', tagPunctuation: '#f8f8f2', attribute: '#50fa78', key: '#f8f8f2',
          yamlKey: '#80ffea', yamlValue: '#f8f8f2', anchor: '#f89580', annotation: '#80ffea', heading: '#9580ff', link: '#f780bf', code: '#feff80'
        },
        styles: { comment: 'italic', docComment: 'italic', constant: 'italic', attribute: 'italic', annotation: 'italic', heading: 'italic' }
      }
    }
  },
  'monokai-pro': {
    name: 'Monokai Pro',
    family: 'JetBrains',
    dark: {
      background: '#403e41', foreground: '#fcfcfa', mutedForeground: 'color-mix(in oklab, #939293 65%, #fcfcfa)', border: '#2d2a2e', input: '#5b595c',
      primary: '#ffd866', primaryForeground: '#221f22', destructive: '#ff6188', valid: '#a9dc76',
      terminal: {
        cursor: '#ffd866', selection: '#6e6c6f',
        ansi: ['#403e41', '#ff6188', '#a9dc76', '#ffd866', '#fc9867', '#ab9df2', '#78dce8', '#939293', '#939293', '#ff6188', '#a9dc76', '#ffd866', '#fc9867', '#ab9df2', '#78dce8', '#fcfcfa']
      },
      editor: {
        background: '#2d2a2e', selection: '#403e41', lineHighlight: '#3b3539', lineNumber: '#5b595c', lineNumberActive: '#c1c0c0', cursor: '#fcfcfa',
        brackets: ['#939293', '#939293', '#939293', '#939293', '#939293', '#939293'],
        syntax: {
          keyword: '#ff6188', control: '#ff6188', string: '#ffd866', escape: '#78dce8', regexp: '#ffd866', number: '#ab9df2', comment: '#727072',
          docComment: '#727072', type: '#a9dc76', function: '#a9dc76', variable: '#fcfcfa', constant: '#f59762', literal: '#ab9df2',
          delimiter: '#939293', operator: '#ff6188', tag: '#ff6188', tagPunctuation: '#939293', attribute: '#78dce8', key: '#fcfcfa',
          yamlKey: '#ff6188', yamlValue: '#ffd866', anchor: '#a9dc76', annotation: '#78dce8', heading: '#a9dc76', link: '#a9dc76', code: '#ab9df2'
        },
        styles: { keyword: 'italic', control: 'italic', comment: 'italic', docComment: 'italic', literal: 'italic', attribute: 'italic', yamlKey: 'italic', code: 'italic' }
      }
    }
  },
  'synthwave-84': {
    name: 'SynthWave \'84',
    family: 'JetBrains',
    dark: {
      background: '#382c4d', foreground: '#ffffff', mutedForeground: 'color-mix(in oklab, #999999 65%, #ffffff)',
      border: 'color-mix(in oklab, #ffffff 14%, #382c4d)', input: '#848bbd', primary: '#f92aad', primaryForeground: '#ffffff', destructive: '#fe4450',
      valid: '#72f1b8',
      terminal: {
        cursor: '#f92aad', selection: '#463465',
        ansi: ['#382c4d', '#fe4450', '#72f1b8', '#fede5d', '#7059ab', '#ff7edb', '#03edf9', '#999999', '#999999', '#fe4450', '#72f1b8', '#fede5d', '#7059ab', '#ff7edb', '#03edf9', '#ffffff']
      },
      editor: {
        background: '#262335', selection: '#444251', lineHighlight: '#463564', lineNumberActive: '#d4d3d7', cursor: '#f97e72',
        brackets: ['#36f9f6', '#36f9f6', '#36f9f6', '#36f9f6', '#36f9f6', '#36f9f6'],
        syntax: {
          keyword: '#fede5d', control: '#fede5d', string: '#ff8b39', escape: '#36f9f6', regexp: '#36f9f6', number: '#f97e72', comment: '#848bbd',
          docComment: '#848bbd', type: '#f92aad', function: '#36f9f6', variable: '#e4f3fa', constant: '#f97e72', literal: '#fede5d',
          delimiter: '#36f9f6', operator: '#fede5d', tag: '#72f1b8', tagPunctuation: '#36f9f6', attribute: '#fede5d', key: '#72f1b8',
          yamlKey: '#ff6363', yamlValue: '#ffffff', anchor: '#ffffff', annotation: '#03edf9', heading: '#ff7edb', link: '#ffffff', code: '#03edf9'
        },
        styles: { keyword: 'italic', control: 'italic', comment: 'italic', docComment: 'italic', attribute: 'italic', code: 'italic' }
      }
    }
  },
  'cobalt2': {
    name: 'Cobalt2',
    family: 'JetBrains',
    dark: {
      background: '#122738', foreground: '#e1efff', mutedForeground: 'color-mix(in oklab, #aaaaaa 65%, #e1efff)', border: '#0d3a58', input: '#6a879c',
      primary: '#ffc600', primaryForeground: '#15232d', destructive: '#ff628c', valid: '#7cfcba',
      terminal: {
        ansi: ['#e1efff', '#ff628c', '#7cfcba', '#ffc600', '#0088ff', '#ff79c6', '#9effff', '#e1efff', '#e1efff', '#ff628c', '#7cfcba', '#ffc600', '#0088ff', '#ff79c6', '#9effff', '#ffffff']
      },
      editor: {
        background: '#193549', selection: '#234e6d', lineHighlight: '#1f4662', lineNumber: '#aaaaaa',
        brackets: ['#e1efff', '#e1efff', '#e1efff', '#e1efff', '#e1efff', '#e1efff'],
        syntax: {
          keyword: '#ff9d00', control: '#ff9d00', string: '#a5ff90', escape: '#ff628c', regexp: '#a5ff90', number: '#ff628c', comment: '#0088ff',
          docComment: '#0088ff', type: '#ffc600', function: '#ffc600', variable: '#e1efff', constant: '#ff628c', literal: '#ff628c',
          delimiter: '#e1efff', operator: '#ff9d00', tag: '#9effff', tagPunctuation: '#e1efff', attribute: '#ffc600', key: '#ffc600',
          yamlKey: '#9effff', yamlValue: '#ffc600', anchor: '#ffc600', annotation: '#ffc600', heading: '#ffc600', link: '#7cfcba', code: '#a5ff90'
        },
        styles: { comment: 'italic', docComment: 'italic', attribute: 'italic' }
      }
    }
  },
  'shades-of-purple': {
    name: 'Shades of Purple',
    family: 'JetBrains',
    dark: {
      background: '#222244', foreground: '#e1efff', mutedForeground: 'color-mix(in oklab, #a599e9 65%, #e1efff)', border: '#313059', input: '#747898',
      primary: '#fad000', primaryForeground: '#1e1e3f', destructive: '#ec3a37', valid: '#3ad900',
      terminal: {
        ansi: ['#e1efff', '#ec3a37', '#3ad900', '#fad000', '#7857fe', '#ff2c70', '#9effff', '#b362ff', '#b362ff', '#ec3a37', '#3ad900', '#fad000', '#7857fe', '#ff2c70', '#9effff', '#eafff1']
      },
      editor: {
        background: '#2d2b55', selection: '#5e6184', lineHighlight: '#25224d', lineNumber: '#a599e9', lineNumberActive: '#a599e9',
        brackets: ['#e1efff', '#e1efff', '#e1efff', '#e1efff', '#e1efff', '#e1efff'],
        syntax: {
          keyword: '#ff9d00', control: '#ff9d00', string: '#a5ff90', escape: '#ff628c', regexp: '#a5ff90', number: '#ff628c', comment: '#b362ff',
          docComment: '#b362ff', type: '#fad000', function: '#fad000', variable: '#e1efff', constant: '#ff628c', literal: '#ff628c',
          delimiter: '#e1efff', operator: '#ff9d00', tag: '#9effff', tagPunctuation: '#e1efff', attribute: '#fad000', key: '#fad000',
          yamlKey: '#fad000', yamlValue: '#a5ff90', anchor: '#fad000', annotation: '#fad000', heading: '#fad000', link: '#fad000', code: '#a5ff90'
        },
        styles: { comment: 'italic', docComment: 'italic', attribute: 'italic' }
      }
    }
  },
  'noctis': {
    name: 'Noctis',
    family: 'JetBrains',
    dark: {
      background: '#073940', foreground: '#b2cacd', mutedForeground: 'color-mix(in oklab, #a5b5b5 65%, #b2cacd)',
      border: 'color-mix(in oklab, #b2cacd 14%, #073940)', input: '#47686c', primary: '#40d4e7', primaryForeground: '#041d20', destructive: '#e34e1c',
      valid: '#49e9a6',
      terminal: {
        cursor: '#40d4e7',
        ansi: ['#073940', '#e34e1c', '#49e9a6', '#e4b781', '#16a3b6', '#df769b', '#40d4e7', '#5b858b', '#5b858b', '#e66533', '#49e9a6', '#e4b781', '#16a3b6', '#df769b', '#40d4e7', '#b4ddd7']
      },
      editor: {
        background: '#052529', selection: '#0e6671', lineHighlight: '#062e32', lineNumber: '#4e6b6e', lineNumberActive: '#169fb1', cursor: '#85efff',
        brackets: ['#b2cacd', '#b2cacd', '#b2cacd', '#b2cacd', '#b2cacd', '#b2cacd'],
        syntax: {
          keyword: '#df769b', control: '#df769b', string: '#49e9a6', escape: '#49ace9', regexp: '#49e9a6', number: '#7060eb', comment: '#5b858b',
          docComment: '#5b858b', type: '#49ace9', function: '#16a3b6', variable: '#e4b781', constant: '#d5971a', literal: '#7060eb',
          delimiter: '#b2cacd', operator: '#df769b', tag: '#e66533', tagPunctuation: '#5b858b', attribute: '#d5971a', key: '#e4b781',
          yamlKey: '#e66533', yamlValue: '#b2cacd', anchor: '#d5971a', annotation: '#d67e5c', heading: '#49e9a6', link: '#16a3b6', code: '#49e9a6'
        },
        styles: { keyword: 'italic', control: 'italic', comment: 'italic', docComment: 'italic', literal: 'italic', operator: 'bold', attribute: 'italic', annotation: 'bold', code: 'italic' }
      }
    }
  },
  'moonlight': {
    name: 'Moonlight',
    family: 'JetBrains',
    dark: {
      background: '#2f334d', foreground: '#c8d3f5', mutedForeground: 'color-mix(in oklab, #a9b8e8 65%, #c8d3f5)', border: '#222436', input: '#828bb8',
      primary: '#74a0f1', primaryForeground: '#191a2a', destructive: '#ff5370', valid: '#7af8ca',
      terminal: {
        cursor: '#74a0f1',
        ansi: ['#444a73', '#ff5370', '#7af8ca', '#ffdb8e', '#70b0ff', '#baacff', '#7fdaff', '#7f85a3', '#7f85a3', '#ff5370', '#7af8ca', '#ffdb8e', '#70b0ff', '#baacff', '#7fdaff', '#c8d3f5']
      },
      editor: {
        background: '#222436', selection: '#444a73', lineHighlight: '#2f334d', lineNumber: '#444a73', lineNumberActive: '#828bb8', cursor: '#4fd6be',
        brackets: ['#7fdaff', '#7fdaff', '#7fdaff', '#7fdaff', '#7fdaff', '#7fdaff'],
        syntax: {
          keyword: '#baacff', control: '#baacff', string: '#7af8ca', escape: '#7af8ca', regexp: '#b4f9f8', number: '#ff9668', comment: '#7e8eda',
          docComment: '#7e8eda', type: '#ffdb8e', function: '#70b0ff', variable: '#e4f3fa', constant: '#e4f3fa', literal: '#baacff',
          delimiter: '#7fdaff', operator: '#baacff', tag: '#ff757f', tagPunctuation: '#b4c2f0', attribute: '#ffbd76', key: '#70b0ff',
          yamlKey: '#ff6363', yamlValue: '#c8d3f5', anchor: '#c8d3f5', annotation: '#70b0ff', heading: '#7fdaff', link: '#70b0ff', code: '#baacff'
        },
        styles: { keyword: 'italic', control: 'italic', comment: 'italic', docComment: 'italic', attribute: 'italic', code: 'italic' }
      }
    }
  },
  'arc-dark': {
    name: 'Arc Dark',
    family: 'JetBrains',
    dark: {
      background: '#2f343f', foreground: '#d3dae3', mutedForeground: 'color-mix(in oklab, #8b9eb5 65%, #d3dae3)', border: '#404552', input: '#a2a2a2',
      primary: '#5294e2', primaryForeground: '#ffffff', destructive: '#cf6a4c', valid: '#8f9d6a',
      terminal: {
        selection: '#414181',
        ansi: ['#383c4a', '#cf6a4c', '#8f9d6a', '#f9ee98', '#7587a6', '#9b859d', '#47bc9b', '#a7a7a7', '#a7a7a7', '#cf6a4c', '#8f9d6a', '#f9ee98', '#7587a6', '#9b859d', '#47bc9b', '#f8f8f0']
      },
      editor: {
        background: '#262b33', selection: '#444773', lineHighlight: '#3e424d', lineNumber: '#5c6066', lineNumberActive: '#afafb0',
        brackets: ['#a7a7a7', '#a7a7a7', '#a7a7a7', '#a7a7a7', '#a7a7a7', '#a7a7a7'],
        syntax: {
          keyword: '#9b859d', control: '#9b859d', string: '#8f9d6a', escape: '#a7a7a7', regexp: '#8f9d6a', number: '#cda869', comment: '#747c84',
          docComment: '#747c84', type: '#47bc9b', function: '#7587a6', variable: '#cf6a4c', constant: '#cda869', literal: '#cda869',
          delimiter: '#a7a7a7', operator: '#a7a7a7', tag: '#cf6a4c', tagPunctuation: '#a7a7a7', attribute: '#f9ee98', key: '#9b859d',
          yamlKey: '#cf6a4c', yamlValue: '#a7a7a7', anchor: '#e8bf6a', annotation: '#47bc9b', heading: '#8f9d6a', link: '#7587a6', code: '#9b859d'
        },
        styles: { keyword: 'italic', control: 'italic', comment: 'italic', docComment: 'italic', attribute: 'italic', code: 'italic' }
      }
    }
  },
  'omni': {
    name: 'Omni',
    family: 'JetBrains',
    dark: {
      background: '#252131', foreground: '#e1e1e6', mutedForeground: 'color-mix(in oklab, #9280c4 65%, #e1e1e6)', border: '#15121e', input: '#5a4b81',
      primary: '#ff79c6', primaryForeground: '#13111b', destructive: '#ed4556', valid: '#67e480',
      terminal: {
        cursor: '#ff79c6',
        ansi: ['#e1e1e6', '#ed4556', '#67e480', '#e7de79', '#78d1e1', '#988bc7', '#a1efe4', '#626483', '#626483', '#ed4556', '#00f769', '#e7de79', '#78d1e1', '#988bc7', '#a4ffff', '#f7f7fb']
      },
      editor: {
        background: '#191622', selection: '#41414d', lineHighlight: '#252131', lineNumber: '#5a4b81', cursor: '#e1e1e6',
        brackets: ['#e1e1e6', '#e1e1e6', '#e1e1e6', '#e1e1e6', '#e1e1e6', '#e1e1e6'],
        syntax: {
          keyword: '#ff79c6', control: '#ff79c6', string: '#e7de79', escape: '#ff79c6', regexp: '#e7de79', number: '#78d1e1', comment: '#5a4b81',
          docComment: '#5a4b81', type: '#988bc7', function: '#67e480', variable: '#e1e1e6', constant: '#78d1e1', literal: '#988bc7',
          delimiter: '#e1e1e6', operator: '#ff79c6', tag: '#ff79c6', tagPunctuation: '#e1e1e6', attribute: '#67e480', key: '#988bc7',
          yamlKey: '#988bc7', yamlValue: '#e1e1e6', anchor: '#988bc7', annotation: '#988bc7', heading: '#78d1e1', link: '#ff79c6', code: '#e1e1e6'
        },
        styles: { docComment: 'italic', constant: 'italic', literal: 'italic', attribute: 'italic', annotation: 'italic', heading: 'italic' }
      }
    }
  },
  'winter-is-coming': {
    name: 'Winter is Coming',
    family: 'JetBrains',
    dark: {
      background: '#0e293f', foreground: '#a7dbf7', mutedForeground: 'color-mix(in oklab, #7799bb 65%, #a7dbf7)', border: '#2b2f40', input: '#496b81',
      primary: '#219fd5', primaryForeground: '#ffffff', destructive: '#ef5350', valid: '#bcf0c0',
      terminal: {
        cursor: '#219fd5',
        ansi: ['#0e2637', '#ef5350', '#bcf0c0', '#f7ecb5', '#87aff4', '#00bff9', '#00bff9', '#999999', '#999999', '#6dbdfa', '#bcf0c0', '#f7ecb5', '#7e57c2', '#00bff9', '#00bff9', '#f6fdf7']
      },
      editor: {
        background: '#011627', selection: '#103362', lineHighlight: '#042444', lineNumber: '#219fd5', lineNumberActive: '#ffffff', cursor: '#00bff9',
        brackets: ['#ffffff', '#ffffff', '#ffffff', '#ffffff', '#ffffff', '#ffffff'],
        syntax: {
          keyword: '#00bff9', control: '#00bff9', string: '#bcf0c0', escape: '#bcf0c0', regexp: '#bcf0c0', number: '#8dec95', comment: '#999999',
          docComment: '#999999', type: '#d29ffc', function: '#87aff4', variable: '#d6deeb', constant: '#92b6f4', literal: '#f29fd8',
          delimiter: '#ffffff', operator: '#00bff9', tag: '#6dbdfa', tagPunctuation: '#a7dbf7', attribute: '#f7ecb5', key: '#91dacd',
          yamlKey: '#bcf0c0', yamlValue: '#bcf0c0', anchor: '#d29ffc', annotation: '#87aff4', heading: '#5abeb0', link: '#bcf0c0', code: '#f7ecb5'
        },
        styles: { keyword: 'italic', control: 'italic', comment: 'italic', docComment: 'italic', attribute: 'italic', annotation: 'italic', code: 'italic' }
      }
    }
  },
  'material-forest': {
    name: 'Material Forest',
    family: 'JetBrains',
    dark: {
      background: '#003535', foreground: '#b2c2b0', mutedForeground: 'color-mix(in oklab, #49694d 65%, #b2c2b0)',
      border: 'color-mix(in oklab, #b2c2b0 14%, #003535)', input: '#005454', primary: '#ffcc80', primaryForeground: '#002020', destructive: '#ff5370',
      valid: '#c3e88d',
      terminal: {
        ansi: ['#003535', '#ff5370', '#c3e88d', '#ffcb6b', '#82aaff', '#c792ea', '#89ddff', '#005454', '#005454', '#ff5370', '#c3e88d', '#ffcb6b', '#82aaff', '#c792ea', '#89ddff', '#f8f8f0']
      },
      editor: {
        background: '#002828', foreground: '#c3cee3', selection: '#1e611e', lineHighlight: '#002020', lineNumber: '#1e621e',
        lineNumberActive: '#005454',
        brackets: ['#89ddff', '#89ddff', '#89ddff', '#89ddff', '#89ddff', '#89ddff'],
        syntax: {
          keyword: '#c792ea', control: '#c792ea', string: '#c3e88d', escape: '#89ddff', regexp: '#c3e88d', number: '#f78c6c', comment: '#005454',
          docComment: '#005454', type: '#ffcb6b', function: '#82aaff', variable: '#eeffe3', constant: '#f78c6c', literal: '#f78c6c',
          delimiter: '#89ddff', operator: '#89ddff', tag: '#f07178', tagPunctuation: '#89ddff', attribute: '#ffcb6b', key: '#c792ea',
          yamlKey: '#f07178', yamlValue: '#89ddff', anchor: '#e8bf6a', annotation: '#82aaff', heading: '#c3e88d', link: '#82aaff', code: '#c792ea'
        },
        styles: { keyword: 'italic', control: 'italic', comment: 'italic', docComment: 'italic', literal: 'italic', attribute: 'italic', code: 'italic' }
      }
    }
  },
  'material-volcano': {
    name: 'Material Volcano',
    family: 'JetBrains',
    dark: {
      background: '#390000', foreground: '#ffeaea', mutedForeground: 'color-mix(in oklab, #ffd0aa 65%, #ffeaea)',
      border: 'color-mix(in oklab, #ffeaea 14%, #390000)', input: '#7f3c3c', primary: '#00bcd4', primaryForeground: '#300000', destructive: '#ff5370',
      valid: '#c3e88d',
      terminal: {
        selection: '#750000',
        ansi: ['#700000', '#ff5370', '#c3e88d', '#ffcb6b', '#82aaff', '#c792ea', '#89ddff', '#7f6451', '#7f6451', '#ff5370', '#c3e88d', '#ffcb6b', '#82aaff', '#c792ea', '#89ddff', '#f8f8f0']
      },
      editor: {
        background: '#200000', foreground: '#c3cee3', selection: '#700000', lineHighlight: '#2a0000', lineNumber: '#7f3c3c',
        lineNumberActive: '#7f6451',
        brackets: ['#89ddff', '#89ddff', '#89ddff', '#89ddff', '#89ddff', '#89ddff'],
        syntax: {
          keyword: '#c792ea', control: '#c792ea', string: '#c3e88d', escape: '#89ddff', regexp: '#c3e88d', number: '#f78c6c', comment: '#7f6451',
          docComment: '#7f6451', type: '#ffcb6b', function: '#82aaff', variable: '#eeffe3', constant: '#f78c6c', literal: '#f78c6c',
          delimiter: '#89ddff', operator: '#89ddff', tag: '#f07178', tagPunctuation: '#89ddff', attribute: '#ffcb6b', key: '#c792ea',
          yamlKey: '#f07178', yamlValue: '#89ddff', anchor: '#e8bf6a', annotation: '#82aaff', heading: '#c3e88d', link: '#82aaff', code: '#c792ea'
        },
        styles: { keyword: 'italic', control: 'italic', comment: 'italic', docComment: 'italic', literal: 'italic', attribute: 'italic', code: 'italic' }
      }
    }
  },
  'material-space': {
    name: 'Material Space',
    family: 'JetBrains',
    dark: {
      background: '#292f4d', foreground: '#efeff1', mutedForeground: 'color-mix(in oklab, #959daa 65%, #efeff1)', border: '#313852', input: '#5a6270',
      primary: '#ad9bf6', primaryForeground: '#060f2f', destructive: '#ff5370', valid: '#c3e88d',
      terminal: {
        selection: '#383f56',
        ansi: ['#313852', '#ff5370', '#c3e88d', '#ffcb6b', '#82aaff', '#c792ea', '#89ddff', '#959daa', '#959daa', '#ff5370', '#c3e88d', '#ffcb6b', '#82aaff', '#c792ea', '#89ddff', '#f8f8f0']
      },
      editor: {
        background: '#1b2240', foreground: '#c3cee3', selection: '#303c6a', lineHighlight: '#383f56', lineNumber: '#959daa',
        lineNumberActive: '#ffc18f',
        brackets: ['#89ddff', '#89ddff', '#89ddff', '#89ddff', '#89ddff', '#89ddff'],
        syntax: {
          keyword: '#c792ea', control: '#c792ea', string: '#c3e88d', escape: '#89ddff', regexp: '#c3e88d', number: '#f78c6c', comment: '#959daa',
          docComment: '#959daa', type: '#ffcb6b', function: '#82aaff', variable: '#eeffe3', constant: '#f78c6c', literal: '#f78c6c',
          delimiter: '#89ddff', operator: '#89ddff', tag: '#f07178', tagPunctuation: '#89ddff', attribute: '#ffcb6b', key: '#c792ea',
          yamlKey: '#f07178', yamlValue: '#89ddff', anchor: '#e8bf6a', annotation: '#82aaff', heading: '#c3e88d', link: '#82aaff', code: '#c792ea'
        },
        styles: { keyword: 'italic', control: 'italic', comment: 'italic', docComment: 'italic', literal: 'italic', attribute: 'italic', code: 'italic' }
      }
    }
  },
  'material-sky-blue': {
    name: 'Material Sky Blue',
    family: 'JetBrains',
    light: {
      background: '#e4f2f2', card: '#f1fffe', foreground: '#005761', mutedForeground: 'color-mix(in oklab, #01579b 65%, #005761)', border: '#d0edf1',
      input: '#87a7ab', primary: '#00c6e0', primaryForeground: '#1a1a1a', destructive: '#f76d47', valid: '#91b859',
      terminal: {
        cursor: '#00c6e0',
        ansi: ['#005761', '#f76d47', '#91b859', '#e2931d', '#6182b8', '#945eb8', '#39adb5', '#005761', '#005761', '#f76d47', '#91b859', '#e2931d', '#6182b8', '#945eb8', '#39adb5', '#f8f8f0']
      },
      editor: {
        background: '#f1fffe', selection: '#ade2eb', lineHighlight: '#ecf0f1', lineNumber: '#cfd8dc', lineNumberActive: '#01579b', cursor: '#272727',
        brackets: ['#39adb5', '#39adb5', '#39adb5', '#39adb5', '#39adb5', '#39adb5'],
        syntax: {
          keyword: '#945eb8', control: '#945eb8', string: '#91b859', escape: '#005761', regexp: '#91b859', number: '#f76d47', comment: '#01579b',
          docComment: '#01579b', type: '#e2931d', function: '#6182b8', variable: '#272727', constant: '#f76d47', literal: '#f76d47',
          delimiter: '#39adb5', operator: '#39adb5', tag: '#e53935', tagPunctuation: '#6dc2b8', attribute: '#e2931d', key: '#945eb8',
          yamlKey: '#e53935', yamlValue: '#39adb5', anchor: '#0000ff', annotation: '#6182b8', heading: '#91b859', link: '#6182b8', code: '#945eb8'
        },
        styles: { keyword: 'italic', control: 'italic', comment: 'italic', docComment: 'italic', literal: 'italic', attribute: 'italic', code: 'italic' }
      }
    }
  },
  'material-sandy-beach': {
    name: 'Material Sandy Beach',
    family: 'JetBrains',
    light: {
      background: 'color-mix(in oklab, #fff8ed 93%, #546e7a)', card: '#fff8ed', foreground: '#546e7a',
      mutedForeground: 'color-mix(in oklab, #888477 65%, #546e7a)', border: '#d9d4c7', input: '#b8b6a5', primary: '#53c7f0',
      primaryForeground: '#1a1a1a', destructive: '#f76d47', valid: '#91b859',
      terminal: {
        cursor: '#53c7f0',
        ansi: ['#546e7a', '#f76d47', '#91b859', '#e2931d', '#6182b8', '#945eb8', '#39adb5', '#546e7a', '#546e7a', '#f76d47', '#91b859', '#e2931d', '#6182b8', '#945eb8', '#39adb5', '#f8f8f0']
      },
      editor: {
        background: '#fff8ed', selection: '#e7c496', lineHighlight: '#ecf0f1', lineNumber: '#888477', lineNumberActive: '#888477', cursor: '#272727',
        brackets: ['#39adb5', '#39adb5', '#39adb5', '#39adb5', '#39adb5', '#39adb5'],
        syntax: {
          keyword: '#945eb8', control: '#945eb8', string: '#91b859', escape: '#546e7a', regexp: '#91b859', number: '#f76d47', comment: '#888477',
          docComment: '#888477', type: '#e2931d', function: '#6182b8', variable: '#272727', constant: '#f76d47', literal: '#f76d47',
          delimiter: '#39adb5', operator: '#39adb5', tag: '#e53935', tagPunctuation: '#6dc2b8', attribute: '#e2931d', key: '#945eb8',
          yamlKey: '#e53935', yamlValue: '#39adb5', anchor: '#0000ff', annotation: '#6182b8', heading: '#91b859', link: '#6182b8', code: '#945eb8'
        },
        styles: { keyword: 'italic', control: 'italic', comment: 'italic', docComment: 'italic', literal: 'italic', attribute: 'italic', code: 'italic' }
      }
    }
  }
}
