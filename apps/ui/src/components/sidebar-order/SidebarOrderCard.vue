<script setup lang="ts">
import { Pencil } from '@lucide/vue'
import SidebarOrderDialog from '@/components/sidebar-order/SidebarOrderDialog.vue'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { isBoolean, useKeptState } from '@/composables/useKeptState'

const open = useKeptState(() => 'sidebar-order-open', () => false, isBoolean)
</script>

<template>
  <Card>
    <CardHeader>
      <CardTitle>Sidebar</CardTitle>
      <CardDescription>The order of the sections, and of the rows and projects of each section.</CardDescription>
      <CardAction>
        <Button
          size="sm"
          variant="outline"
          class="gap-1.5"
          @click="open = true"
        >
          <Pencil class="size-3.5" />
          Edit
        </Button>
      </CardAction>
    </CardHeader>
    <SidebarOrderDialog v-model:open="open" />
  </Card>
</template>
