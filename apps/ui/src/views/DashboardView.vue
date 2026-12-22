<script setup lang="ts">
import { Icon } from '@iconify/vue'
import { TriangleAlert } from '@lucide/vue'
import BootstrapCard from '@/components/BootstrapCard.vue'
import CertificatesCard from '@/components/CertificatesCard.vue'
import IntegrationLink from '@/components/IntegrationLink.vue'
import SidebarOrderCard from '@/components/sidebar-order/SidebarOrderCard.vue'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { ABOUT_LINKS } from '@/lib/about'
import configStore from '@/stores/config'
import wsStore from '@/stores/ws'

const version = window.devtool?.version ?? '0.0.0'
</script>

<template>
  <div class="h-full space-y-6 overflow-auto p-6">
    <div
      v-if="configStore.integrations.value.length"
      class="grid gap-2 sm:grid-cols-2 xl:grid-cols-3"
    >
      <IntegrationLink
        v-for="integration in configStore.integrations.value"
        :key="integration.slug"
        :integration="integration"
      />
    </div>
    <Card class="max-w-3xl">
      <CardHeader>
        <CardTitle>Server <sup>{{ version }}</sup></CardTitle>
        <CardDescription>Configuration status and validation warnings.</CardDescription>
        <CardAction class="flex items-center gap-1">
          <Button
            v-for="link in ABOUT_LINKS"
            :key="link.url"
            as-child
            size="icon"
            variant="ghost"
          >
            <a
              :href="link.url"
              target="_blank"
              rel="noopener"
              :title="link.label"
            >
              <Icon
                :icon="link.icon"
                class="size-4"
              />
            </a>
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent class="space-y-4">
        <Button
          variant="secondary"
          @click="wsStore.reconfigure()"
        >
          Rescan Config Paths
        </Button>
        <div
          v-if="configStore.warnings.value.length > 0"
          class="space-y-2"
        >
          <div
            v-for="warning in configStore.warnings.value"
            :key="warning"
            class="flex items-start gap-2 rounded-md border border-destructive/40 bg-destructive/10 p-2 text-sm text-destructive"
          >
            <TriangleAlert class="mt-0.5 size-4 shrink-0" />
            <span>{{ warning }}</span>
          </div>
        </div>
        <p
          v-else
          class="text-sm text-muted-foreground"
        >
          No warnings detected.
        </p>
      </CardContent>
    </Card>
    <BootstrapCard />
    <SidebarOrderCard />
    <CertificatesCard />
  </div>
</template>
