'use server'

/* ── Шагъ 8 «Измененіе темы»: действия канцелярии ──
   Виза зав. кафедрой (отметка факта подписи бумаги) → сборка общего
   проекта приказа-измененія (какъ №334-ст / №516-ст) → подписанъ
   (№ и дата реального приказа) → «применить» перезаписывает подачи:
   старая тема возвращается въ каталогъ, новая утверждается.
   Официальный приказ подписывает ректоратъ — въ системѣ только № и дата. */

import { createClient } from '@/lib/supabase/server'

async function requireSecretaryOrDeputy() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Не авторизован')

  const { data: profile } = await supabase
    .from('profiles')
    .select('role')
    .eq('id', user.id)
    .single()

  if (profile?.role !== 'secretary' && profile?.role !== 'deputy') {
    throw new Error('Доступ только для канцелярии')
  }

  return { userId: user.id, role: profile.role as 'secretary' | 'deputy' }
}

/* ── Виза зав. кафедрой (после визы руководителя) ── */
export async function markHeadOk(changeId: string) {
  await requireSecretaryOrDeputy()
  const supabase = await createClient()

  const { data: change } = await supabase
    .from('topic_changes')
    .select('id, status')
    .eq('id', changeId)
    .maybeSingle()

  if (!change) {
    return { success: false, error: 'Заявление не найдено' }
  }
  if (change.status !== 'supervisor_ok') {
    return { success: false, error: 'Сначала нужна виза руководителя' }
  }

  const { error } = await supabase
    .from('topic_changes')
    .update({
      status: 'head_ok',
      head_signed_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', changeId)

  if (error) return { success: false, error: error.message }
  return { success: true }
}

/* ── Отказ канцелярии (с заметкой) ── */
export async function rejectChangeRequest(changeId: string, note: string) {
  await requireSecretaryOrDeputy()
  const supabase = await createClient()

  const why = note.trim()
  if (!why) {
    return { success: false, error: 'Укажите причину отказа' }
  }

  const { data: change } = await supabase
    .from('topic_changes')
    .select('id, status')
    .eq('id', changeId)
    .maybeSingle()

  if (!change) {
    return { success: false, error: 'Заявление не найдено' }
  }
  if (!['pending', 'supervisor_ok', 'head_ok'].includes(change.status)) {
    return { success: false, error: 'Отказ возможен только до приказа-изменения' }
  }

  const { error } = await supabase
    .from('topic_changes')
    .update({ status: 'rejected', decided_note: why, updated_at: new Date().toISOString() })
    .eq('id', changeId)

  if (error) return { success: false, error: error.message }
  return { success: true }
}

/* ── Собрать проектъ приказа-измененія изъ всехъ согласованныхъ заявленій ── */
export async function generateChangeOrder(cycleId: string) {
  await requireSecretaryOrDeputy()
  const supabase = await createClient()

  // открытый приказъ уже есть? (какъ въ generateOrder: одинъ открытый на циклъ)
  const { data: openOrder } = await supabase
    .from('change_orders')
    .select('id')
    .eq('cycle_id', cycleId)
    .in('status', ['draft', 'signed'])
    .limit(1)
  if (openOrder && openOrder.length > 0) {
    return { success: false, error: 'Открытый приказ-изменение уже есть — подпишите и примените его или удалите проектъ' }
  }

  // все согласованные заявленія цикла
  const { data: ready } = await supabase
    .from('topic_changes')
    .select('id')
    .eq('cycle_id', cycleId)
    .eq('status', 'head_ok')
  if (!ready || ready.length === 0) {
    return { success: false, error: 'Нет заявлений съ визой зав. кафедрой' }
  }

  const { data: order, error: orderError } = await supabase
    .from('change_orders')
    .insert({ cycle_id: cycleId, status: 'draft' })
    .select('id')
    .single()
  if (orderError || !order) {
    return { success: false, error: orderError?.message || 'Не удалось создать приказ-изменение' }
  }

  const ids = ready.map((r) => r.id)
  const { error: itemsError } = await supabase
    .from('topic_changes')
    .update({ status: 'in_order', change_order_id: order.id, updated_at: new Date().toISOString() })
    .in('id', ids)

  if (itemsError) {
    // откатъ — какъ въ generateOrder
    await supabase.from('change_orders').delete().eq('id', order.id)
    return { success: false, error: 'Заявления не внесены въ приказъ: ' + itemsError.message }
  }

  return { success: true, count: ids.length }
}

/* ── Удалить проектъ (заявления возвращаются въ «согласовано») ── */
export async function deleteChangeOrder(orderId: string) {
  await requireSecretaryOrDeputy()
  const supabase = await createClient()

  const { data: order } = await supabase
    .from('change_orders')
    .select('id, status')
    .eq('id', orderId)
    .maybeSingle()

  if (!order) {
    return { success: false, error: 'Приказ-изменение не найдено' }
  }
  if (order.status !== 'draft') {
    return { success: false, error: 'Удалить можно только проектъ' }
  }

  const { error: itemsError } = await supabase
    .from('topic_changes')
    .update({ status: 'head_ok', change_order_id: null, updated_at: new Date().toISOString() })
    .eq('change_order_id', orderId)
  if (itemsError) {
    return { success: false, error: 'Заявления не возвращены: ' + itemsError.message }
  }

  const { error } = await supabase
    .from('change_orders')
    .delete()
    .eq('id', orderId)

  if (error) return { success: false, error: error.message }
  return { success: true }
}

/* ── Подписанъ: внести № и дату реального приказа ректората ── */
export async function setChangeOrderSigned(orderId: string, orderNo: string, orderDate: string | null) {
  await requireSecretaryOrDeputy()
  const supabase = await createClient()

  const no = orderNo.trim()
  if (!no) {
    return { success: false, error: 'Укажите номер приказа (какъ въ документе ректората)' }
  }

  const { data: order } = await supabase
    .from('change_orders')
    .select('id, status')
    .eq('id', orderId)
    .maybeSingle()

  if (!order) {
    return { success: false, error: 'Приказ-изменение не найдено' }
  }
  if (order.status !== 'draft') {
    return { success: false, error: '№ и дата вносятся только въ проектъ' }
  }

  const { error } = await supabase
    .from('change_orders')
    .update({
      status: 'signed',
      order_no: no,
      order_date: orderDate?.trim() || null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', orderId)

  if (error) return { success: false, error: error.message }
  return { success: true }
}

/* ── Применить: перезапись тем по всемъ пунктамъ ──
   Тема изъ каталога: старая → въ каталогъ, новая → утверждена,
   подача получаетъ новую тему и формулировку.
   Своя формулировка: тема создаётся (руководитель прежній, сразу
   «утверждена»), подача перезаписывается. */
export async function applyChangeOrder(orderId: string) {
  await requireSecretaryOrDeputy()
  const supabase = await createClient()

  const { data: order } = await supabase
    .from('change_orders')
    .select('id, status, order_no')
    .eq('id', orderId)
    .maybeSingle()

  if (!order) {
    return { success: false, error: 'Приказ-изменение не найдено' }
  }
  if (order.status !== 'signed') {
    return { success: false, error: 'Применить можно только подписанный приказъ (внесите № и дату)' }
  }

  const { data: items } = await supabase
    .from('topic_changes')
    .select('id, application_id, old_topic_id, new_topic_id, new_title')
    .eq('change_order_id', orderId)
    .eq('status', 'in_order')

  if (!items || items.length === 0) {
    return { success: false, error: 'Въ приказѣ нетъ заявлений' }
  }

  for (const item of items) {
    const { data: app } = await supabase
      .from('applications')
      .select('id, cycle_id, topic_id, final_title')
      .eq('id', item.application_id)
      .single()
    if (!app) {
      return { success: false, error: 'Подача не найдена по пункту приказа' }
    }

    const { data: oldTopic } = await supabase
      .from('topics')
      .select('id, supervisor_id')
      .eq('id', app.topic_id)
      .single()
    if (!oldTopic) {
      return { success: false, error: 'Прежняя тема не найдена' }
    }

    let newTopicId = item.new_topic_id
    let newTitle = item.new_title

    if (newTopicId) {
      // тема изъ каталога: должна быть свободна
      const { data: nt } = await supabase
        .from('topics')
        .select('id, title, status')
        .eq('id', newTopicId)
        .single()
      if (!nt) {
        return { success: false, error: 'Новая тема не найдена' }
      }
      if (nt.status !== 'catalog') {
        return { success: false, error: `Тема «${nt.title}» уже утверждена — заявление нужно обновить` }
      }
      newTitle = nt.title
      const { error: upErr } = await supabase
        .from('topics')
        .update({ status: 'approved' })
        .eq('id', newTopicId)
      if (upErr) return { success: false, error: upErr.message }
    } else {
      // своя формулировка: создаём тему (руководитель прежній)
      const { data: created, error: insErr } = await supabase
        .from('topics')
        .insert({
          cycle_id: app.cycle_id,
          supervisor_id: oldTopic.supervisor_id,
          title: item.new_title,
          source: 'new',
          status: 'approved',
        })
        .select('id')
        .single()
      if (insErr || !created) {
        return { success: false, error: insErr?.message || 'Не удалось создать тему по формулировке' }
      }
      newTopicId = created.id
    }

    // перезапись подачи
    const { error: appErr } = await supabase
      .from('applications')
      .update({ topic_id: newTopicId, final_title: newTitle })
      .eq('id', app.id)
    if (appErr) return { success: false, error: appErr.message }

    // прежняя тема возвращается въ каталогъ
    const { error: oldErr } = await supabase
      .from('topics')
      .update({ status: 'catalog' })
      .eq('id', oldTopic.id)
    if (oldErr) return { success: false, error: oldErr.message }

    // пунктъ → применено
    const { error: itemErr } = await supabase
      .from('topic_changes')
      .update({ status: 'applied', updated_at: new Date().toISOString() })
      .eq('id', item.id)
    if (itemErr) return { success: false, error: itemErr.message }
  }

  const { error } = await supabase
    .from('change_orders')
    .update({ status: 'applied', updated_at: new Date().toISOString() })
    .eq('id', orderId)
  if (error) return { success: false, error: error.message }

  return { success: true, count: items.length }
}
