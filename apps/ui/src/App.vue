<script setup lang="ts">
import { computed, onMounted, watch } from 'vue'
import { RouterView } from 'vue-router'
import { useFavicon, useTitle } from '@vueuse/core'
import AppSidebar from '@/components/AppSidebar.vue'
import BootstrapDialog from '@/components/BootstrapDialog.vue'
import CommandDialog from '@/components/CommandDialog.vue'
import CommandInputsDialog from '@/components/CommandInputsDialog.vue'
import EmbedFrames from '@/components/EmbedFrames.vue'
import ForgeHoverCard from '@/components/forge/ForgeHoverCard.vue'
import GlobalHint from '@/components/GlobalHint.vue'
import McpRequestDialog from '@/components/mcp/McpRequestDialog.vue'
import McpToasts from '@/components/mcp/McpToasts.vue'
import SecretPromptDialog from '@/components/SecretPromptDialog.vue'
import SidebarFrame from '@/components/SidebarFrame.vue'
import SidebarToggle from '@/components/SidebarToggle.vue'
import bootstrapStore from '@/stores/bootstrap'
import commandRunsStore from '@/stores/command-runs'
import configStore from '@/stores/config'
import layoutStore from '@/stores/layout'
import mcpStore from '@/stores/mcp'
import secretsStore from '@/stores/secrets'
import worktreesStore from '@/stores/worktrees'
import wsStore from '@/stores/ws'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'

/**
 * The actions waiting for the developer: the requests of agents, the secrets to type and what the machine still needs,
 * none while disconnected.
 */
const waiting = computed(() => wsStore.connected.value
  ? (mcpStore.state.value?.pending.length ?? 0) + secretsStore.waiting.value.length + bootstrapStore.proposed.value.length
  : 0)

useTitle(computed(() => waiting.value ? `(${waiting.value}) ${configStore.displayName.value}` : configStore.displayName.value))
watch(waiting, count => {
  const published = count ? navigator.setAppBadge?.(count) : navigator.clearAppBadge?.()
  void published?.catch(() => undefined)
}, { immediate: true })
useFavicon(computed(() => `/app-icon?loaded=${configStore.loadedAt.value}`))
worktreesStore.follow()
watch([() => wsStore.ready.value, () => configStore.loadedAt.value], ([ready]) => {
  if (ready) {
    wsStore.gitRead(true)
  }
}, { immediate: true })

/** What the page tells while disconnected: connecting the first time, else why the connection was lost. */
const connectionStatus = computed(() => {
  if (wsStore.reconnecting.value) {
    return `${wsStore.error.value ?? 'Disconnected from server.'} Reconnecting automatically...`
  }
  return wsStore.loading.value ? 'Connecting to server...' : wsStore.error.value || 'Disconnected from server'
})

onMounted(() => {
  if (!wsStore.connected.value && !wsStore.loading.value) {
    wsStore.connect()
  }
})
</script>

<template>
  <div
    v-if="!wsStore.connected.value"
    class="flex h-full w-full items-center justify-center p-6"
  >
    <Card class="w-full max-w-lg">
      <CardHeader>
        <CardTitle>Server</CardTitle>
        <CardDescription>
          {{ connectionStatus }}
        </CardDescription>
      </CardHeader>
      <CardContent v-if="!wsStore.loading.value || wsStore.reconnecting.value">
        <Button
          :disabled="wsStore.loading.value"
          @click="wsStore.connect()"
        >
          Try To Reconnect
        </Button>
      </CardContent>
    </Card>
  </div>
  <div
    v-else
    class="flex h-full w-full overflow-hidden"
  >
    <SidebarFrame
      side="left"
      class="w-80 border-r bg-card"
    >
      <AppSidebar class="min-w-0 flex-1" />
    </SidebarFrame>
    <div
      class="flex min-w-0 flex-1 flex-col"
      :inert="layoutStore.covers('left')"
    >
      <header
        v-if="layoutStore.narrow.value"
        class="flex h-11 shrink-0 items-center gap-2 border-b bg-card px-2"
        :inert="layoutStore.opened.value !== null"
      >
        <SidebarToggle
          side="left"
          in-bar
        />
        <span class="min-w-0 flex-1 truncate text-sm font-medium">{{ configStore.displayName.value }}</span>
        <SidebarToggle
          side="right"
          in-bar
        />
      </header>
      <main class="min-h-0 flex-1 overflow-hidden">
        <RouterView v-slot="{ Component }">
          <KeepAlive include="GitView">
            <component :is="Component" />
          </KeepAlive>
        </RouterView>
      </main>
    </div>
    <EmbedFrames />
    <BootstrapDialog />
    <CommandDialog
      v-if="commandRunsStore.current.value"
      :key="commandRunsStore.current.value.tag"
      :tag="commandRunsStore.current.value.tag"
      :title="commandRunsStore.current.value.title"
      @finished="commandRunsStore.current.value.onFinished?.()"
      @closed="commandRunsStore.close()"
    />
    <CommandInputsDialog />
    <McpRequestDialog />
    <McpToasts />
    <SecretPromptDialog />
    <GlobalHint />
    <ForgeHoverCard />
  </div>
</template>
