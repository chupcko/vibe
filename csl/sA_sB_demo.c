#include <stdio.h>
#include "dq_list.h"

/* Anchor type stored inside sB. */
DQ_DECLARE_ANCHOR(adqB_Item);

/* Root type stored inside sA. */
DQ_DECLARE_ROOT(adqB_Item, dqB_Item);

/* Carrier: extra member of anchor type. */
typedef struct sB
{
    int value;
    adqB_Item anchor;
} sB;

/* Owner: root embedded as value. */
typedef struct sA
{
    dqB_Item root;
} sA;

/* Full typed API for this carrier/anchor/root triple. */
DQ_DEFINE_LIST(sB, adqB_Item, dqB_Item, anchor)

static void print_all(const char *label, sA *owner)
{
    printf("%s:", label);
    DQ_FOR_EACH(dqB_Item, sB, &owner->root, it)
    {
        printf(" %d", it->value);
    }
    printf("\n");
}

int main(void)
{
    sA owner;
    sB first;
    sB second;
    sB third;
    sB *backref;
    sB *step;

    dqB_Item_init(&owner.root);

    first.value = 1;
    second.value = 2;
    third.value = 3;
    sB_anchor_init(&first);
    sB_anchor_init(&second);
    sB_anchor_init(&third);

    dqB_Item_insert_last(&owner.root, &first);
    dqB_Item_insert_last(&owner.root, &second);
    dqB_Item_insert_last(&owner.root, &third);
    print_all("after insert", &owner);

    /* Carrier address recovered from anchor address only. */
    backref = sB_from_anchor(&second.anchor);
    printf("from anchor: %d\n", backref->value);

    /* Forward walk with typed next. */
    step = dqB_Item_first(&owner.root);
    if (step != NULL)
    {
        step = dqB_Item_next(&owner.root, step);
    }
    if (step != NULL)
    {
        printf("second node: %d\n", step->value);
    }

    dqB_Item_remove(&owner.root, &second);
    print_all("after remove", &owner);

    return 0;
}
