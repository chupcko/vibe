#ifndef RB_TREE_H
#define RB_TREE_H

#include <stddef.h>

/* Anchor stored inside the carrier. Holds tree links and color. */
#define RB_DECLARE_ANCHOR(AnchorType) \
    typedef struct AnchorType         \
    {                                 \
        struct AnchorType *left;      \
        struct AnchorType *right;     \
        struct AnchorType *parent;    \
        int red;                      \
    } AnchorType

/* Root stored inside the owner. Holds tree entry and sentinel. */
#define RB_DECLARE_ROOT(AnchorType, RootType) \
    typedef struct RootType                   \
    {                                         \
        AnchorType nil;                       \
        AnchorType *root;                     \
    } RootType

/* Typed red black tree. Carrier holds one AnchorType member,
   owner holds one RootType. CmpFn orders two carriers:
   negative when first is smaller, zero when equal,
   positive when first is greater. Equal keys go right. */
#define RB_DEFINE_TREE(Carrier, AnchorType, RootType, member, CmpFn)                                      \
    static inline void RootType##_init(RootType *tree)                                                    \
    {                                                                                                     \
        tree->nil.left = &tree->nil;                                                                      \
        tree->nil.right = &tree->nil;                                                                     \
        tree->nil.parent = &tree->nil;                                                                    \
        tree->nil.red = 0;                                                                                \
        tree->root = &tree->nil;                                                                          \
    }                                                                                                     \
    static inline void AnchorType##_init(AnchorType *self)                                                 \
    {                                                                                                     \
        self->left = NULL;                                                                                \
        self->right = NULL;                                                                               \
        self->parent = NULL;                                                                              \
        self->red = 0;                                                                                    \
    }                                                                                                     \
    static inline void Carrier##_anchor_init(Carrier *item)                                                \
    {                                                                                                     \
        AnchorType##_init(&(item->member));                                                               \
    }                                                                                                     \
    static inline Carrier *Carrier##_from_anchor(AnchorType *link)                                         \
    {                                                                                                     \
        return (Carrier *)((char *)link - offsetof(Carrier, member));                                      \
    }                                                                                                     \
    static inline const Carrier *Carrier##_from_anchor_const(const AnchorType *link)                       \
    {                                                                                                     \
        return (const Carrier *)((const char *)link - offsetof(Carrier, member));                          \
    }                                                                                                     \
    static inline AnchorType *Carrier##_to_anchor(Carrier *item)                                           \
    {                                                                                                     \
        return &(item->member);                                                                           \
    }                                                                                                     \
    static inline int Carrier##_is_linked(const Carrier *item)                                             \
    {                                                                                                     \
        return item->member.parent != NULL;                                                               \
    }                                                                                                     \
    static inline int RootType##_is_empty(const RootType *tree)                                           \
    {                                                                                                     \
        return (const AnchorType *)tree->root == &tree->nil;                                              \
    }                                                                                                     \
    static inline void RootType##_rotate_left(RootType *tree, AnchorType *pos)                             \
    {                                                                                                     \
        AnchorType *nil = &tree->nil;                                                                     \
        AnchorType *right = pos->right;                                                                   \
        pos->right = right->left;                                                                         \
        if (right->left != nil)                                                                           \
        {                                                                                                 \
            right->left->parent = pos;                                                                    \
        }                                                                                                 \
        right->parent = pos->parent;                                                                      \
        if (pos->parent == nil)                                                                           \
        {                                                                                                 \
            tree->root = right;                                                                           \
        }                                                                                                 \
        else if (pos == pos->parent->left)                                                                 \
        {                                                                                                 \
            pos->parent->left = right;                                                                    \
        }                                                                                                 \
        else                                                                                              \
        {                                                                                                 \
            pos->parent->right = right;                                                                   \
        }                                                                                                 \
        right->left = pos;                                                                                \
        pos->parent = right;                                                                              \
    }                                                                                                     \
    static inline void RootType##_rotate_right(RootType *tree, AnchorType *pos)                            \
    {                                                                                                     \
        AnchorType *nil = &tree->nil;                                                                     \
        AnchorType *left = pos->left;                                                                     \
        pos->left = left->right;                                                                          \
        if (left->right != nil)                                                                           \
        {                                                                                                 \
            left->right->parent = pos;                                                                    \
        }                                                                                                 \
        left->parent = pos->parent;                                                                       \
        if (pos->parent == nil)                                                                           \
        {                                                                                                 \
            tree->root = left;                                                                            \
        }                                                                                                 \
        else if (pos == pos->parent->right)                                                                \
        {                                                                                                 \
            pos->parent->right = left;                                                                    \
        }                                                                                                 \
        else                                                                                              \
        {                                                                                                 \
            pos->parent->left = left;                                                                     \
        }                                                                                                 \
        left->right = pos;                                                                                \
        pos->parent = left;                                                                               \
    }                                                                                                     \
    static inline void RootType##_insert_fixup(RootType *tree, AnchorType *node)                            \
    {                                                                                                     \
        while (node->parent->red != 0)                                                                     \
        {                                                                                                 \
            if (node->parent == node->parent->parent->left)                                                \
            {                                                                                             \
                AnchorType *uncle = node->parent->parent->right;                                           \
                if (uncle->red != 0)                                                                      \
                {                                                                                         \
                    node->parent->red = 0;                                                                \
                    uncle->red = 0;                                                                       \
                    node->parent->parent->red = 1;                                                        \
                    node = node->parent->parent;                                                          \
                }                                                                                         \
                else                                                                                      \
                {                                                                                         \
                    if (node == node->parent->right)                                                       \
                    {                                                                                     \
                        node = node->parent;                                                              \
                        RootType##_rotate_left(tree, node);                                                \
                    }                                                                                     \
                    node->parent->red = 0;                                                                \
                    node->parent->parent->red = 1;                                                        \
                    RootType##_rotate_right(tree, node->parent->parent);                                   \
                }                                                                                         \
            }                                                                                             \
            else                                                                                          \
            {                                                                                             \
                AnchorType *uncle = node->parent->parent->left;                                            \
                if (uncle->red != 0)                                                                      \
                {                                                                                         \
                    node->parent->red = 0;                                                                \
                    uncle->red = 0;                                                                       \
                    node->parent->parent->red = 1;                                                        \
                    node = node->parent->parent;                                                          \
                }                                                                                         \
                else                                                                                      \
                {                                                                                         \
                    if (node == node->parent->left)                                                        \
                    {                                                                                     \
                        node = node->parent;                                                              \
                        RootType##_rotate_right(tree, node);                                               \
                    }                                                                                     \
                    node->parent->red = 0;                                                                \
                    node->parent->parent->red = 1;                                                        \
                    RootType##_rotate_left(tree, node->parent->parent);                                    \
                }                                                                                         \
            }                                                                                             \
        }                                                                                                 \
        tree->root->red = 0;                                                                              \
    }                                                                                                     \
    static inline void RootType##_insert(RootType *tree, Carrier *item)                                    \
    {                                                                                                     \
        AnchorType *nil = &tree->nil;                                                                     \
        AnchorType *node = &(item->member);                                                               \
        AnchorType *parent = nil;                                                                         \
        AnchorType *walk = tree->root;                                                                    \
        int order;                                                                                        \
        node->left = nil;                                                                                 \
        node->right = nil;                                                                                \
        node->red = 1;                                                                                    \
        while (walk != nil)                                                                                \
        {                                                                                                 \
            int step;                                                                                     \
            parent = walk;                                                                                \
            step = CmpFn(item, Carrier##_from_anchor(walk));                                               \
            if (step < 0)                                                                                 \
            {                                                                                             \
                walk = walk->left;                                                                        \
            }                                                                                             \
            else                                                                                          \
            {                                                                                             \
                walk = walk->right;                                                                       \
            }                                                                                             \
        }                                                                                                 \
        node->parent = parent;                                                                            \
        if (parent == nil)                                                                                \
        {                                                                                                 \
            tree->root = node;                                                                            \
        }                                                                                                 \
        else                                                                                              \
        {                                                                                                 \
            order = CmpFn(item, Carrier##_from_anchor(parent));                                            \
            if (order < 0)                                                                                \
            {                                                                                             \
                parent->left = node;                                                                      \
            }                                                                                             \
            else                                                                                          \
            {                                                                                             \
                parent->right = node;                                                                     \
            }                                                                                             \
        }                                                                                                 \
        RootType##_insert_fixup(tree, node);                                                              \
    }                                                                                                     \
    static inline void RootType##_transplant(RootType *tree, AnchorType *old_node, AnchorType *new_node)   \
    {                                                                                                     \
        AnchorType *nil = &tree->nil;                                                                     \
        if (old_node->parent == nil)                                                                      \
        {                                                                                                 \
            tree->root = new_node;                                                                        \
        }                                                                                                 \
        else if (old_node == old_node->parent->left)                                                       \
        {                                                                                                 \
            old_node->parent->left = new_node;                                                            \
        }                                                                                                 \
        else                                                                                              \
        {                                                                                                 \
            old_node->parent->right = new_node;                                                           \
        }                                                                                                 \
        new_node->parent = old_node->parent;                                                              \
    }                                                                                                     \
    static inline AnchorType *RootType##_sub_min(AnchorType *nil, AnchorType *node)                        \
    {                                                                                                     \
        while (node->left != nil)                                                                         \
        {                                                                                                 \
            node = node->left;                                                                            \
        }                                                                                                 \
        return node;                                                                                      \
    }                                                                                                     \
    static inline AnchorType *RootType##_sub_max(AnchorType *nil, AnchorType *node)                        \
    {                                                                                                     \
        while (node->right != nil)                                                                        \
        {                                                                                                 \
            node = node->right;                                                                           \
        }                                                                                                 \
        return node;                                                                                      \
    }                                                                                                     \
    static inline void RootType##_remove_fixup(RootType *tree, AnchorType *node)                            \
    {                                                                                                     \
        while (node != tree->root && node->red == 0)                                                       \
        {                                                                                                 \
            if (node == node->parent->left)                                                                \
            {                                                                                             \
                AnchorType *other = node->parent->right;                                                   \
                if (other->red != 0)                                                                      \
                {                                                                                         \
                    other->red = 0;                                                                       \
                    node->parent->red = 1;                                                                \
                    RootType##_rotate_left(tree, node->parent);                                            \
                    other = node->parent->right;                                                           \
                }                                                                                         \
                if (other->left->red == 0 && other->right->red == 0)                                       \
                {                                                                                         \
                    other->red = 1;                                                                       \
                    node = node->parent;                                                                  \
                }                                                                                         \
                else                                                                                      \
                {                                                                                         \
                    if (other->right->red == 0)                                                            \
                    {                                                                                     \
                        other->left->red = 0;                                                             \
                        other->red = 1;                                                                   \
                        RootType##_rotate_right(tree, other);                                              \
                        other = node->parent->right;                                                      \
                    }                                                                                     \
                    other->red = node->parent->red;                                                        \
                    node->parent->red = 0;                                                                \
                    other->right->red = 0;                                                                \
                    RootType##_rotate_left(tree, node->parent);                                            \
                    node = tree->root;                                                                    \
                }                                                                                         \
            }                                                                                             \
            else                                                                                          \
            {                                                                                             \
                AnchorType *other = node->parent->left;                                                    \
                if (other->red != 0)                                                                      \
                {                                                                                         \
                    other->red = 0;                                                                       \
                    node->parent->red = 1;                                                                \
                    RootType##_rotate_right(tree, node->parent);                                           \
                    other = node->parent->left;                                                           \
                }                                                                                         \
                if (other->right->red == 0 && other->left->red == 0)                                       \
                {                                                                                         \
                    other->red = 1;                                                                       \
                    node = node->parent;                                                                  \
                }                                                                                         \
                else                                                                                      \
                {                                                                                         \
                    if (other->left->red == 0)                                                             \
                    {                                                                                     \
                        other->right->red = 0;                                                            \
                        other->red = 1;                                                                   \
                        RootType##_rotate_left(tree, other);                                               \
                        other = node->parent->left;                                                       \
                    }                                                                                     \
                    other->red = node->parent->red;                                                        \
                    node->parent->red = 0;                                                                \
                    other->left->red = 0;                                                                 \
                    RootType##_rotate_right(tree, node->parent);                                           \
                    node = tree->root;                                                                    \
                }                                                                                         \
            }                                                                                             \
        }                                                                                                 \
        node->red = 0;                                                                                    \
    }                                                                                                     \
    static inline void RootType##_remove(RootType *tree, Carrier *item)                                    \
    {                                                                                                     \
        AnchorType *nil = &tree->nil;                                                                     \
        AnchorType *node = &(item->member);                                                               \
        AnchorType *take = node;                                                                          \
        AnchorType *fix;                                                                                  \
        int take_was_red = take->red;                                                                     \
        if (node->left == nil)                                                                            \
        {                                                                                                 \
            fix = node->right;                                                                            \
            RootType##_transplant(tree, node, node->right);                                               \
        }                                                                                                 \
        else if (node->right == nil)                                                                      \
        {                                                                                                 \
            fix = node->left;                                                                             \
            RootType##_transplant(tree, node, node->left);                                                \
        }                                                                                                 \
        else                                                                                              \
        {                                                                                                 \
            take = RootType##_sub_min(nil, node->right);                                                  \
            take_was_red = take->red;                                                                     \
            fix = take->right;                                                                            \
            if (take->parent == node)                                                                     \
            {                                                                                             \
                fix->parent = take;                                                                       \
            }                                                                                             \
            else                                                                                          \
            {                                                                                             \
                RootType##_transplant(tree, take, take->right);                                            \
                take->right = node->right;                                                                \
                take->right->parent = take;                                                               \
            }                                                                                             \
            RootType##_transplant(tree, node, take);                                                      \
            take->left = node->left;                                                                      \
            take->left->parent = take;                                                                    \
            take->red = node->red;                                                                        \
        }                                                                                                 \
        if (take_was_red == 0)                                                                            \
        {                                                                                                 \
            RootType##_remove_fixup(tree, fix);                                                           \
        }                                                                                                 \
        node->left = NULL;                                                                                \
        node->right = NULL;                                                                               \
        node->parent = NULL;                                                                              \
        node->red = 0;                                                                                    \
    }                                                                                                     \
    static inline Carrier *RootType##_find(const RootType *tree, const Carrier *key)                        \
    {                                                                                                     \
        const AnchorType *nil = &tree->nil;                                                               \
        const AnchorType *walk = tree->root;                                                              \
        while (walk != nil)                                                                               \
        {                                                                                                 \
            int order = CmpFn(key, Carrier##_from_anchor_const(walk));                                     \
            if (order == 0)                                                                                \
            {                                                                                             \
                return (Carrier *)Carrier##_from_anchor_const(walk);                                       \
            }                                                                                             \
            if (order < 0)                                                                                \
            {                                                                                             \
                walk = walk->left;                                                                        \
            }                                                                                             \
            else                                                                                          \
            {                                                                                             \
                walk = walk->right;                                                                       \
            }                                                                                             \
        }                                                                                                 \
        return NULL;                                                                                      \
    }                                                                                                     \
    static inline Carrier *RootType##_first(const RootType *tree)                                          \
    {                                                                                                     \
        const AnchorType *nil = &tree->nil;                                                               \
        const AnchorType *walk = tree->root;                                                              \
        if (walk == nil)                                                                                  \
        {                                                                                                 \
            return NULL;                                                                                  \
        }                                                                                                 \
        while (walk->left != nil)                                                                         \
        {                                                                                                 \
            walk = walk->left;                                                                            \
        }                                                                                                 \
        return (Carrier *)Carrier##_from_anchor_const(walk);                                               \
    }                                                                                                     \
    static inline Carrier *RootType##_last(const RootType *tree)                                           \
    {                                                                                                     \
        const AnchorType *nil = &tree->nil;                                                               \
        const AnchorType *walk = tree->root;                                                              \
        if (walk == nil)                                                                                  \
        {                                                                                                 \
            return NULL;                                                                                  \
        }                                                                                                 \
        while (walk->right != nil)                                                                        \
        {                                                                                                 \
            walk = walk->right;                                                                           \
        }                                                                                                 \
        return (Carrier *)Carrier##_from_anchor_const(walk);                                               \
    }                                                                                                     \
    static inline Carrier *RootType##_next(const RootType *tree, const Carrier *item)                      \
    {                                                                                                     \
        const AnchorType *nil = &tree->nil;                                                               \
        const AnchorType *node = &(item->member);                                                          \
        const AnchorType *walk;                                                                           \
        if (node->right != nil)                                                                           \
        {                                                                                                 \
            walk = node->right;                                                                           \
            while (walk->left != nil)                                                                     \
            {                                                                                             \
                walk = walk->left;                                                                        \
            }                                                                                             \
            return (Carrier *)Carrier##_from_anchor_const(walk);                                           \
        }                                                                                                 \
        walk = node->parent;                                                                              \
        while (walk != nil && node == walk->right)                                                        \
        {                                                                                                 \
            node = walk;                                                                                  \
            walk = walk->parent;                                                                          \
        }                                                                                                 \
        if (walk == nil)                                                                                  \
        {                                                                                                 \
            return NULL;                                                                                  \
        }                                                                                                 \
        return (Carrier *)Carrier##_from_anchor_const(walk);                                               \
    }                                                                                                     \
    static inline Carrier *RootType##_prev(const RootType *tree, const Carrier *item)                      \
    {                                                                                                     \
        const AnchorType *nil = &tree->nil;                                                               \
        const AnchorType *node = &(item->member);                                                          \
        const AnchorType *walk;                                                                           \
        if (node->left != nil)                                                                            \
        {                                                                                                 \
            walk = node->left;                                                                            \
            while (walk->right != nil)                                                                    \
            {                                                                                             \
                walk = walk->right;                                                                       \
            }                                                                                             \
            return (Carrier *)Carrier##_from_anchor_const(walk);                                           \
        }                                                                                                 \
        walk = node->parent;                                                                              \
        while (walk != nil && node == walk->left)                                                         \
        {                                                                                                 \
            node = walk;                                                                                  \
            walk = walk->parent;                                                                          \
        }                                                                                                 \
        if (walk == nil)                                                                                  \
        {                                                                                                 \
            return NULL;                                                                                  \
        }                                                                                                 \
        return (Carrier *)Carrier##_from_anchor_const(walk);                                               \
    }

/* Forward iteration over one root. */
#define RB_FOR_EACH(RootType, Carrier, tree_ptr, it)                            \
    for (Carrier *(it) = RootType##_first(tree_ptr); (it) != NULL;              \
         (it) = RootType##_next((tree_ptr), (it)))

#endif
