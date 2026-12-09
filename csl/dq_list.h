#ifndef DQ_LIST_H
#define DQ_LIST_H

#include <stddef.h>

/* Anchor stored inside the carrier. */
#define DQ_DECLARE_ANCHOR(AnchorType) \
    typedef struct AnchorType          \
    {                                  \
        struct AnchorType *next;       \
        struct AnchorType *prev;       \
    } AnchorType

/* Root stored inside the owner. */
#define DQ_DECLARE_ROOT(AnchorType, RootType) \
    typedef struct RootType                   \
    {                                         \
        AnchorType head;                      \
    } RootType

/* Typed intrusive list: carrier holds AnchorType member, owner holds RootType. */
#define DQ_DEFINE_LIST(Carrier, AnchorType, RootType, member)                                     \
    static inline void RootType##_init(RootType *root)                                            \
    {                                                                                            \
        root->head.next = &root->head;                                                           \
        root->head.prev = &root->head;                                                           \
    }                                                                                            \
    static inline void AnchorType##_init(AnchorType *self)                                        \
    {                                                                                            \
        self->next = NULL;                                                                       \
        self->prev = NULL;                                                                       \
    }                                                                                            \
    static inline void Carrier##_anchor_init(Carrier *item)                                       \
    {                                                                                            \
        AnchorType##_init(&(item->member));                                                      \
    }                                                                                            \
    static inline Carrier *Carrier##_from_anchor(AnchorType *link)                                \
    {                                                                                            \
        return (Carrier *)((char *)link - offsetof(Carrier, member));                             \
    }                                                                                            \
    static inline const Carrier *Carrier##_from_anchor_const(const AnchorType *link)              \
    {                                                                                            \
        return (const Carrier *)((const char *)link - offsetof(Carrier, member));                 \
    }                                                                                            \
    static inline AnchorType *Carrier##_to_anchor(Carrier *item)                                  \
    {                                                                                            \
        return &(item->member);                                                                  \
    }                                                                                            \
    static inline int Carrier##_is_linked(const Carrier *item)                                    \
    {                                                                                            \
        return item->member.next != NULL;                                                        \
    }                                                                                            \
    static inline int RootType##_is_empty(const RootType *root)                                  \
    {                                                                                            \
        return root->head.next == &root->head;                                                   \
    }                                                                                            \
    static inline void RootType##_link_after(AnchorType *pos, AnchorType *node)                   \
    {                                                                                            \
        node->prev = pos;                                                                        \
        node->next = pos->next;                                                                  \
        pos->next->prev = node;                                                                  \
        pos->next = node;                                                                        \
    }                                                                                            \
    static inline void RootType##_link_before(AnchorType *pos, AnchorType *node)                  \
    {                                                                                            \
        node->next = pos;                                                                        \
        node->prev = pos->prev;                                                                  \
        pos->prev->next = node;                                                                  \
        pos->prev = node;                                                                        \
    }                                                                                            \
    static inline void RootType##_unlink(AnchorType *node)                                        \
    {                                                                                            \
        node->prev->next = node->next;                                                           \
        node->next->prev = node->prev;                                                           \
        node->next = NULL;                                                                       \
        node->prev = NULL;                                                                       \
    }                                                                                            \
    static inline Carrier *RootType##_first(const RootType *root)                                 \
    {                                                                                            \
        const AnchorType *head = &root->head;                                                    \
        if (head->next == head)                                                                  \
        {                                                                                        \
            return NULL;                                                                         \
        }                                                                                        \
        return (Carrier *)Carrier##_from_anchor_const(head->next);                                \
    }                                                                                            \
    static inline Carrier *RootType##_last(const RootType *root)                                  \
    {                                                                                            \
        const AnchorType *head = &root->head;                                                    \
        if (head->prev == head)                                                                  \
        {                                                                                        \
            return NULL;                                                                         \
        }                                                                                        \
        return (Carrier *)Carrier##_from_anchor_const(head->prev);                                \
    }                                                                                            \
    static inline Carrier *RootType##_next(const RootType *root, const Carrier *item)             \
    {                                                                                            \
        const AnchorType *head = &root->head;                                                    \
        const AnchorType *next = item->member.next;                                              \
        if (next == head)                                                                        \
        {                                                                                        \
            return NULL;                                                                         \
        }                                                                                        \
        return (Carrier *)Carrier##_from_anchor_const(next);                                      \
    }                                                                                            \
    static inline Carrier *RootType##_prev(const RootType *root, const Carrier *item)             \
    {                                                                                            \
        const AnchorType *head = &root->head;                                                    \
        const AnchorType *prev = item->member.prev;                                              \
        if (prev == head)                                                                        \
        {                                                                                        \
            return NULL;                                                                         \
        }                                                                                        \
        return (Carrier *)Carrier##_from_anchor_const(prev);                                      \
    }                                                                                            \
    static inline void RootType##_insert_first(RootType *root, Carrier *item)                     \
    {                                                                                            \
        RootType##_link_after(&root->head, &(item->member));                                      \
    }                                                                                            \
    static inline void RootType##_insert_last(RootType *root, Carrier *item)                      \
    {                                                                                            \
        RootType##_link_before(&root->head, &(item->member));                                     \
    }                                                                                            \
    static inline void RootType##_insert_after(RootType *root, Carrier *pos, Carrier *item)       \
    {                                                                                            \
        (void)root;                                                                              \
        RootType##_link_after(&(pos->member), &(item->member));                                   \
    }                                                                                            \
    static inline void RootType##_insert_before(RootType *root, Carrier *pos, Carrier *item)      \
    {                                                                                            \
        (void)root;                                                                              \
        RootType##_link_before(&(pos->member), &(item->member));                                  \
    }                                                                                            \
    static inline void RootType##_remove(RootType *root, Carrier *item)                            \
    {                                                                                            \
        (void)root;                                                                              \
        RootType##_unlink(&(item->member));                                                      \
    }

/* Forward iteration over one root. */
#define DQ_FOR_EACH(RootType, Carrier, root_ptr, it)                                   \
    for (Carrier *(it) = RootType##_first(root_ptr); (it) != NULL;                     \
         (it) = RootType##_next((root_ptr), (it)))

/* Forward iteration that stays valid when the current node is removed. */
#define DQ_FOR_EACH_SAFE(RootType, Carrier, root_ptr, it, nxt)                         \
    for (Carrier *(it) = RootType##_first(root_ptr),                                    \
                 *(nxt) = ((it) != NULL ? RootType##_next((root_ptr), (it)) : NULL);    \
         (it) != NULL;                                                                  \
         (it) = (nxt), (nxt) = ((it) != NULL ? RootType##_next((root_ptr), (it)) : NULL))

#endif
