<script setup lang="ts">
import { computed, nextTick, useTemplateRef } from 'vue'
import { Icon } from '@iconify/vue'
import { ChevronRight, RefreshCw, Settings, TriangleAlert } from '@lucide/vue'
import type { CertificatePayload } from '@appsys-sas/devtool-shared'
import BootstrapCard from '@/components/BootstrapCard.vue'
import CertificatesCard from '@/components/CertificatesCard.vue'
import IntegrationLink from '@/components/IntegrationLink.vue'
import SidebarOrderCard from '@/components/sidebar-order/SidebarOrderCard.vue'
import { Button } from '@/components/ui/button'
import { isBoolean, useKeptState } from '@/composables/useKeptState'
import { ABOUT_LINKS } from '@/lib/about'
import type { HomeShown } from '@/lib/home'
import configStore from '@/stores/config'
import wsStore from '@/stores/ws'

const { shown } = defineProps<{
  /** What the page already shows above, left out here. */
  shown: HomeShown
}>()

const version = window.devtool?.version ?? '0.0.0'

const open = useKeptState(() => 'server-settings', () => false, isBoolean)
const certificates = useTemplateRef<InstanceType<typeof CertificatesCard>>('certificates')
const certificatesArea = useTemplateRef<HTMLElement>('certificatesArea')

const warnings = computed(() => configStore.warnings.value.filter(warning => !shown.warnings.has(warning)))
const integrations = computed(() => configStore.integrations.value.filter(integration => !shown.integrations.has(integration.slug)))

/**
 * Unfolds the settings and scrolls to the certificates, where a push of renewed files tells how it goes.
 */
async function showCertificates (): Promise<void> {
  open.value = true
  await nextTick()
  certificatesArea.value?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
}

defineExpose({
  /**
   * Renews a certificate as its button does.
   * @param certificate The certificate.
   */
  renew: (certificate: CertificatePayload): void => certificates.value?.renew(certificate)
})
</script>

<template>
  <section
    class="space-y-4"
    aria-label="Server settings"
  >
    <div class="@container overflow-hidden rounded-xl border bg-card text-card-foreground shadow-sm">
      <div class="flex items-center gap-1 px-2 py-1.5">
        <button
          type="button"
          class="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm font-semibold hover:bg-accent/60"
          :aria-expanded="open"
          @click="open = !open"
        >
          <ChevronRight
            class="size-4 shrink-0 text-muted-foreground transition-transform"
            :class="{ 'rotate-90': open }"
          />
          <Settings class="size-4 shrink-0 text-muted-foreground" />
          <span class="truncate">Server settings</span>
          <span class="shrink-0 text-xs font-normal text-muted-foreground tabular-nums">{{ version }}</span>
        </button>
        <Button
          v-for="link in ABOUT_LINKS"
          :key="link.url"
          as-child
          size="icon-sm"
          variant="ghost"
        >
          <a
            :href="link.url"
            target="_blank"
            rel="noopener"
            :title="link.label"
            :aria-label="link.label"
          >
            <Icon
              :icon="link.icon"
              class="size-4"
            />
          </a>
        </Button>
        <Button
          size="sm"
          variant="secondary"
          title="Read the configuration files again"
          @click="wsStore.reconfigure()"
        >
          <RefreshCw class="size-3.5" />
          <span class="sr-only @xl:not-sr-only">Rescan Config Paths</span>
        </Button>
      </div>
      <div
        v-if="warnings.length"
        class="divide-y border-t"
      >
        <div
          v-for="warning in warnings"
          :key="warning"
          class="flex items-start gap-3 px-4 py-2 text-sm"
        >
          <TriangleAlert class="mt-0.5 size-4 shrink-0 text-destructive" />
          <span class="min-w-0 wrap-anywhere">{{ warning }}</span>
        </div>
      </div>
    </div>
    <div
      v-show="open"
      class="space-y-4"
    >
      <div
        v-if="integrations.length"
        class="grid gap-2 sm:grid-cols-2 xl:grid-cols-3"
      >
        <IntegrationLink
          v-for="integration in integrations"
          :key="integration.slug"
          :integration="integration"
        />
      </div>
      <BootstrapCard :hidden="shown.tasks" />
      <SidebarOrderCard />
      <div ref="certificatesArea">
        <CertificatesCard
          ref="certificates"
          :hidden="shown.certificates"
          @push="showCertificates"
        />
      </div>
    </div>
  </section>
</template>
