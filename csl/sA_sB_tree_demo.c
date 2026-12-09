#include <stdio.h>
#include "rb_tree.h"

/* Anchor type stored inside sB. */
RB_DECLARE_ANCHOR(arbB_Item);

/* Root type stored inside sA. */
RB_DECLARE_ROOT(arbB_Item, rbB_Item);

/* Carrier: extra member of anchor type. */
typedef struct sB
{
    int key;
    arbB_Item anchor;
} sB;

/* Owner: root embedded as value. */
typedef struct sA
{
    rbB_Item root;
} sA;

/* Order carriers by key. */
static int sB_cmp(const sB *left, const sB *right)
{
    return (left->key > right->key) - (left->key < right->key);
}

/* Full typed API for this carrier/anchor/root triple. */
RB_DEFINE_TREE(sB, arbB_Item, rbB_Item, anchor, sB_cmp)

/* Red black and order check. Allows equal keys on the right. */
static int check_sub(const sA *owner, const arbB_Item *node, int has_lo, int lo, int has_hi, int hi, int *black)
{
    int left_black;
    int right_black;
    const sB *item;
    if (node == &owner->root.nil)
    {
        *black = 1;
        return 1;
    }
    item = sB_from_anchor_const(node);
    if ((has_lo && item->key < lo) || (has_hi && item->key >= hi))
    {
        return 0;
    }
    if (node->red && (node->left->red || node->right->red))
    {
        return 0;
    }
    if (!check_sub(owner, node->left, has_lo, lo, 1, item->key, &left_black))
    {
        return 0;
    }
    if (!check_sub(owner, node->right, 1, item->key, has_hi, hi, &right_black))
    {
        return 0;
    }
    if (left_black != right_black)
    {
        return 0;
    }
    *black = left_black + (node->red ? 0 : 1);
    return 1;
}

static int tree_ok(const sA *owner)
{
    int black = 0;
    if (owner->root.root->red)
    {
        return 0;
    }
    return check_sub(owner, owner->root.root, 0, 0, 0, 0, &black);
}

static void print_all(const char *label, sA *owner)
{
    printf("%s:", label);
    RB_FOR_EACH(rbB_Item, sB, &owner->root, it)
    {
        printf(" %d", it->key);
    }
    printf("\n");
}

int main(void)
{
    sA owner;
    sB pool[10];
    int keys[10] = {5, 3, 7, 1, 4, 6, 9, 2, 8, 0};
    int gone[3] = {5, 3, 7};
    sB probe;
    sB *found;
    sB *edge;
    int expect = -1;
    int i;

    rbB_Item_init(&owner.root);
    for (i = 0; i < 10; i++)
    {
        pool[i].key = keys[i];
        sB_anchor_init(&pool[i]);
    }
    for (i = 0; i < 10; i++)
    {
        rbB_Item_insert(&owner.root, &pool[i]);
        if (!tree_ok(&owner))
        {
            printf("broken after insert %d\n", pool[i].key);
            return 1;
        }
    }
    print_all("in order", &owner);
    RB_FOR_EACH(rbB_Item, sB, &owner.root, it)
    {
        if (it->key != expect + 1)
        {
            printf("bad order\n");
            return 1;
        }
        expect = it->key;
    }

    /* Carrier address recovered from anchor address only. */
    found = sB_from_anchor(&pool[4].anchor);
    printf("from anchor: %d\n", found->key);

    /* Find by key through the compare function. */
    probe.key = 4;
    found = rbB_Item_find(&owner.root, &probe);
    if (found == NULL || sB_to_anchor(found) != &found->anchor)
    {
        printf("find failed\n");
        return 1;
    }
    printf("found: %d linked: %d\n", found->key, sB_is_linked(found));

    /* Edge walk both ways. */
    edge = rbB_Item_last(&owner.root);
    printf("last: %d\n", edge->key);
    edge = rbB_Item_prev(&owner.root, edge);
    printf("before last: %d\n", edge->key);

    /* Remove through find. */
    for (i = 0; i < 3; i++)
    {
        probe.key = gone[i];
        found = rbB_Item_find(&owner.root, &probe);
        rbB_Item_remove(&owner.root, found);
        if (!tree_ok(&owner) || sB_is_linked(found))
        {
            printf("broken after remove %d\n", gone[i]);
            return 1;
        }
    }
    print_all("after remove", &owner);

    /* Drain through first. */
    while (!rbB_Item_is_empty(&owner.root))
    {
        rbB_Item_remove(&owner.root, rbB_Item_first(&owner.root));
        if (!tree_ok(&owner))
        {
            printf("broken while draining\n");
            return 1;
        }
    }
    printf("empty: %d\n", rbB_Item_is_empty(&owner.root));
    return 0;
}
