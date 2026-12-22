<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import { CircleX, History, RefreshCw, RotateCcw, ShieldAlert, TriangleAlert, Wrench } from '@lucide/vue'
import type { CertificatePayload } from '@appsys-sas/devtool-shared'
import BootstrapTaskRow from '@/components/BootstrapTaskRow.vue'
import { Button } from '@/components/ui/button'
import WorktreeMark from '@/components/WorktreeMark.vue'
import { bootstrapText } from '@/lib/bootstrap'
import { certificateRenewable, certificateWarning, expiryLabel } from '@/lib/expiry'
import type { HomeAlert } from '@/lib/home'
import { getStreamRoute } from '@/router/utils'
import bootstrapStore from '@/stores/bootstrap'
import wsStore from '@/stores/ws'

const { alert } = defineProps<{
  alert: HomeAlert
}>()

const emit = defineEmits<{
  /** A certificate is to be renewed now. */
  renew: [certificate: CertificatePayload]
}>()

/** The command the row is about, with what its button does, null for any other row. */
const command = computed(() => {
  if (alert.type !== 'failed' && alert.type !== 'outdated') {
    return null
  }
  const { stream, place } = alert.command
  const failed = alert.type === 'failed'
  return {
    stream,
    title: failed ? `${stream.name} failed` : `${stream.name} runs with old values`,
    detail: [place.join(' / '), ...(failed ? [`exit code ${stream.exitCode}`] : [])].filter(Boolean).join(', '),
    route: getStreamRoute(stream.projectSlug, stream.directorySlug, stream.slug, stream.primary),
    action: stream.outdated === 'inputs' ? null : failed ? 'start' as const : 'restart' as const
  }
})
const certificate = computed(() => (alert.type === 'certificate' ? alert.certificate : null))
/** Why the certificate is shown: its error, else when it expires and what to do. */
const certificateText = computed(() => {
  const shown = certificate.value
  if (!shown) {
    return ''
  }
  if (shown.renewal) {
    return 'Renewing…'
  }
  return shown.error ?? [shown.expiresAt ? expiryLabel(shown.expiresAt) : null, certificateWarning(shown)].filter(Boolean).join('. ')
})
</script>

<template>
  <div
    v-if="alert.type === 'setup'"
    class="flex items-center gap-2 px-4 py-2"
  >
    <BootstrapTaskRow
      :task="alert.task"
      secondary
      class="min-w-0 flex-1"
    >
      <template #icon>
        <Wrench class="size-4 shrink-0 text-amber-600 dark:text-amber-400" />
      </template>
      {{ bootstrapText(alert.task) }}
    </BootstrapTaskRow>
    <Button
      size="icon-sm"
      variant="ghost"
      title="Check the setup again"
      aria-label="Check the setup again"
      :disabled="bootstrapStore.checking.value"
      @click="bootstrapStore.check()"
    >
      <RefreshCw
        class="size-3.5"
        :class="{ 'animate-spin': bootstrapStore.checking.value }"
      />
    </Button>
  </div>
  <div
    v-else-if="alert.type === 'warning'"
    class="flex items-start gap-3 px-4 py-2 text-sm"
  >
    <TriangleAlert class="mt-0.5 size-4 shrink-0 text-destructive" />
    <span class="min-w-0 wrap-anywhere">{{ alert.text }}</span>
  </div>
  <div
    v-else
    class="flex items-center gap-3 px-4 py-2 text-sm"
  >
    <CircleX
      v-if="alert.type === 'failed'"
      class="size-4 shrink-0 text-destructive"
    />
    <History
      v-else-if="alert.type === 'outdated'"
      class="size-4 shrink-0 text-amber-600 dark:text-amber-400"
    />
    <ShieldAlert
      v-else
      class="size-4 shrink-0 text-amber-600 dark:text-amber-400"
    />
    <div class="min-w-0 flex-1">
      <p
        class="truncate font-medium"
        :title="command?.title ?? certificate?.name"
      >
        {{ command?.title ?? certificate?.name }}
      </p>
      <p class="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
        <span
          class="truncate"
          :title="command?.detail ?? certificateText"
        >{{ command?.detail ?? certificateText }}</span>
        <WorktreeMark
          v-if="command"
          :project-slug="command.stream.projectSlug"
          :cwd="command.stream.cwd"
        />
      </p>
    </div>
    <template v-if="command">
      <Button
        as-child
        size="sm"
        variant="outline"
      >
        <RouterLink
          :to="command.route"
          :aria-label="`Open ${command.stream.name}`"
        >
          Open
        </RouterLink>
      </Button>
      <Button
        v-if="command.action"
        size="sm"
        variant="outline"
        :aria-label="`Restart ${command.stream.name}`"
        @click="wsStore.updateCommandStream(command.stream.slug, command.action)"
      >
        <RotateCcw class="size-3.5" />
        Restart
      </Button>
    </template>
    <Button
      v-if="certificate && certificateRenewable(certificate)"
      size="sm"
      variant="outline"
      :disabled="certificate.renewal !== null"
      :aria-label="`Renew ${certificate.name}`"
      @click="emit('renew', certificate)"
    >
      <RefreshCw class="size-3.5" />
      Renew
    </Button>
  </div>
</template>
