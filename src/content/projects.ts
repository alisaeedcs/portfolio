export interface Project {
  id: string
  title: string
  description: string[] // one short line each
  shape: 'blob' | 'dotbox' | 'window' | 'robot' | 'card' | 'qr'
  link?: string
  linkLabel?: string // what the link says, when the address itself is too long
}

// `shape` picks the object shown beside each project. More to come: bruinseats and ridesort, once they're deployed.
export const projects: Project[] = [
  {
    id: 'xlerobot',
    title: 'xlerobot',
    description: [
      "i'm training it in nvidia's isaac lab, across thousands of simulations.",
      "when it's ready, it'll help with whatever i ask.",
      'think fetching things from the fridge, folding clothes, doing laundry, and more.',
    ],
    shape: 'robot',
  },
  {
    id: 'swipes-alaikum',
    title: 'swipes alaikum',
    description: [
      'a meal sharing platform for hungry students.',
      'students with extra meal swipes share them with students who need a meal.',
    ],
    shape: 'card',
    link: 'https://swipesalaikum.com',
  },
  {
    id: 'instaqr',
    title: 'instaQR',
    description: [
      'a chrome extension that turns any page into a qr code in one click.',
      'built back in high school, now at 1.6k installs and 230 active users.',
    ],
    shape: 'qr',
    link: 'https://chromewebstore.google.com/detail/instaqr/ckncoamjholdpofaihocckhlioabjppp',
    linkLabel: 'chrome web store',
  },
]
