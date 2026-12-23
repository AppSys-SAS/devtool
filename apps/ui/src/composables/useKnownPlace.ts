import { watch } from 'vue'
import { type RouteLocationRaw, useRoute, useRouter } from 'vue-router'
import configStore from '@/stores/config'

/**
 * Leaves the page of a section or of a project the configuration does not hold, as the address names them: for the page
 * of the section when the configuration holds it, else for the home page. The page stays until the configuration is
 * read, and is looked at again after each move, another move having possibly taken the place of the one asked here.
 */
export function useKnownPlace (): void {
  const route = useRoute()
  const router = useRouter()
  watch((): RouteLocationRaw | null => {
    const { projectSlug, directorySlug } = route.params
    if (!configStore.projects.value || typeof projectSlug !== 'string') {
      return null
    }
    const project = configStore.getProject(projectSlug)
    if (!project) {
      return { name: 'dashboard' }
    }
    return typeof directorySlug !== 'string' || project.directories[directorySlug] ? null : { name: 'project', params: { projectSlug } }
  }, elsewhere => {
    if (elsewhere) {
      void router.push(elsewhere)
    }
  }, { immediate: true })
}
