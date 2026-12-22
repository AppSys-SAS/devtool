import { addIcon } from '@iconify/vue'
import pkg from '../../package.json'

/** A page about the devtool itself. */
export interface AboutLink {
  /** What the page is, shown as the title of its link. */
  label: string
  /** The address of the page. */
  url: string
  /** The Iconify name of the icon of its link. */
  icon: string
}

addIcon('appsys', {
  left: 86,
  top: -11.5,
  width: 648,
  height: 648,
  body: '<path fill="currentColor" d="M615.002,197.688c11.848,20.409 20.637,42.811 25.736,66.575c13.667,-6.709 26.168,-13.969 35.889,-21.978c9.393,-7.739 16.916,-15.323 14.389,-25.276c-2.317,-9.123 -11.463,-12.438 -21.914,-15.103c-15.709,-4.005 -34.923,-4.665 -54.1,-4.218Zm-373.909,180.722c1.481,3.798 3.886,9.634 5.603,13.307c2.119,4.534 4.415,8.969 6.878,13.297c32.268,56.701 93.242,94.984 163.092,94.984c82.868,0 153.252,-53.875 178.007,-128.48c17.577,-5.443 33.01,-10.897 45.309,-15.797c0.648,-0.258 1.288,-0.515 1.919,-0.77c-19.931,106.228 -113.258,186.715 -225.235,186.715c-85.353,0 -159.876,-46.757 -199.305,-116.043c-0.73,-1.283 -1.449,-2.574 -2.155,-3.873c-19.338,0.155 -54.717,-1.131 -81.707,-11.046c-21.986,-8.076 -38.524,-21.913 -44.324,-41.176c-8.030,-26.668 2.981,-49.764 25.14,-68.329c21.299,-17.845 53.948,-31.283 79.099,-40.607c23.544,-101.513 114.622,-177.26 223.253,-177.26c66.628,-0 126.652,28.495 168.542,73.953c31.246,-1.559 67.243,-2.625 94.188,4.245c27.064,6.9 46.006,21.598 52.005,45.223c5.324,20.969 -1.296,40.268 -17.299,57.435c-17.635,18.918 -48.492,35.455 -80.95,49.256c-41.423,17.614 -131.188,44.989 -214.973,51.087c-2.38,0.173 -4.803,0.33 -7.266,0.471c-7.055,13.01 -20.838,21.853 -36.67,21.853c-23.005,0 -41.682,-18.67 -41.682,-41.667c0,-22.996 18.677,-41.667 41.682,-41.667c14.99,0 28.142,7.927 35.487,19.812c1.832,-0.11 3.641,-0.229 5.424,-0.359c69.479,-5.057 143.35,-25.667 186.403,-41.797c-14.924,-88.597 -92.078,-156.179 -184.891,-156.179c-103.484,0 -187.5,84.016 -187.5,187.5c0,8.044 0.507,15.971 1.491,23.75l-41.625,2.853c-1.012,-8.728 -1.532,-17.606 -1.532,-26.604c0,-1.708 0.019,-3.412 0.056,-5.111c-16.615,6.789 -33.925,15.23 -46.482,25.751c-8.269,6.928 -14.998,14.424 -12.001,24.376c1.231,4.089 4.604,6.825 8.487,9.221c6.646,4.101 14.952,7.03 23.712,8.719c14.208,2.74 23.639,4.545 39.603,4.6c15.963,0.056 40.139,-1.849 40.219,-1.645Z"/>'
})

const repository = pkg.repository.url.replace(/^git\+/, '').replace(/\.git$/, '')

/** The desktop application, documentation, source code and author of the devtool. */
export const ABOUT_LINKS: AboutLink[] = [
  { label: 'Download the desktop app', url: 'https://github.com/AppSys-SAS/devtool-desktop/releases/latest', icon: 'lucide:monitor-down' },
  { label: 'Documentation', url: pkg.homepage, icon: 'lucide:book-open' },
  { label: 'Source code on GitHub', url: repository, icon: 'simple-icons:github' },
  { label: `Made by ${pkg.author.name}`, url: pkg.author.url, icon: 'appsys' }
]

/** The text introducing the devtool in the browser console: version, license and links. */
export const ABOUT_TEXT = [
  `devtool ${pkg.version}`,
  `License: ${pkg.license} (${repository}/blob/main/LICENSE)`,
  ...ABOUT_LINKS.map(link => `${link.label}: ${link.url}`),
  `Report an issue: ${repository}/issues`
].join('\n')
