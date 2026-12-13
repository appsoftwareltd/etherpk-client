/**
 * The API an EtherPK extension is written against.
 *
 * An extension is an npm package whose package.json carries an `etherpk` manifest and whose main
 * module exports `activate(context)`. The Client starts it as each graph opens, with an
 * {@link ExtensionContext} for that graph. This package holds the types of that context, of the
 * manifest and of the contract a View follows, and {@link readExtensionPackage}, which checks a
 * manifest the way the Client does. It holds none of the Client's implementation.
 *
 * A declaration, or a member of one, is Stable (`@public`) or Proposed (`@beta`). A Stable one never
 * breaks: it is deprecated and kept. A Proposed one may change in any release, and only the
 * extensions that come with EtherPK may use it. Since 0.14.0 everything is Stable but
 * `contributions`, the Client's own registries. An extension from the Extension Directory uses the
 * Stable part alone, which `etc/etherpk-extension-api.public.api.md` lists.
 *
 * @packageDocumentation
 */

export type {
    CommandHandler,
    ExtensionCommandBar,
    ExtensionCommandMenu,
    ExtensionCommands,
    ExtensionConcepts,
    ExtensionContext,
    ExtensionContextMenu,
    ExtensionContributions,
    ExtensionGraphSidebar,
    ExtensionIcons,
    ExtensionKeybindings,
    ActiveFile,
    ExtensionLayout,
    ExtensionModule,
    ExtensionPersonStorage,
    ExtensionSettings,
    ExtensionShared,
    ExtensionStorage,
    ExtensionTheme,
    ExtensionViews,
    IconMarkup,
    Keybinding,
    NoticeAction,
    NoticeOptions,
} from './context'
export type { AnnotationAction, AnnotationLines, AnnotationSnapshot, ExtensionAnnotations } from './annotations'
export type { AssetDescription, ExtensionAssets, StoredImage, ViewImagesOptions } from './assets'
export type { AuthorizeOptions, ExtensionAuth } from './auth'
export type {
    BlockEditorClosed,
    BlockEditorField,
    BlockEditorOptions,
    ChooseChoice,
    ChooseOptions,
    DialogFrameChanges,
    DialogFrameOptions,
    ExtensionDialogs,
    FormField,
    FormOptions,
    MountedDialogFrame,
    PickDateOptions,
    PromptOptions,
} from './dialogs'
export type { EmbeddedEditorOptions, EmbeddedEditorSource, EmbeddedTaskPart, ExtensionEmbeddedEditors, MountedEmbeddedEditor } from './embedded-editors'
export type { DocumentBacklink, DocumentSearchResult, DocumentSummary, DocumentTask, DocumentText, ExtensionDocuments } from './documents'
export type {
    CaretBlock,
    ExtensionEditor,
    FenceContext,
    FenceEdit,
    FenceImage,
    FenceImageRequest,
    FenceInfo,
    FenceOptions,
    FencePresentation,
    FenceWidget,
    InlinePanel,
    InlinePanelCloseReason,
    InlinePanelOptions,
    LinkAction,
    LinkActionEditor,
    LinkActions,
    LinkActionTarget,
    MountedFence,
    PublishedFence,
    PublishFenceRequest,
    ReplacedBlock,
    QuoteFenceRequest,
} from './editor'
export type { ExtensionEmbeds, FrameOptions } from './embeds'
export type { FramedCommandMenuItem, FramedContextMenuItem, FramedExtensionContext, FramedFenceContext, FramedFenceOptions, FramedFenceWidget, FramedGraphSidebarButton, FramedInlinePanel, FramedInlinePanelOptions, FramedInlinePanelProps, FramedPlayer, FramedWindow, FramedWindowOptions, FramedWindowProps } from './framed'
export type { ExtensionEventName, ExtensionEventPayloads, ExtensionEvents } from './events'
export type { ConceptCandidate, ConceptKind, ExtensionIndex, IndexUpdate, LinkGraph, LinkGraphConcept, LinkGraphLink } from './graph-index'
export type { ExtensionJournal, ExtensionJournalPanels, JournalAdded, JournalAddOptions, JournalPanel, JournalPanelProps, MountedJournalPanel } from './journal'
export type { ExtensionNameFilters, MountedNameFilter, NameFilterOptions } from './name-filters'
export type {
    ExtensionIsolation,
    ExtensionManifest,
    ExtensionPackage,
    ExtensionPermission,
    ReadExtensionPackageResult,
    SettingDeclaration,
    ViewDeclaration,
    ViewRegion,
} from './manifest'
export { EXTENSION_HOSTS_LIMIT, EXTENSION_PERMISSIONS, isDeclaredHost, readExtensionPackage } from './manifest'
export { CLIENT_COMMANDS } from './client-commands'
export type { Fact, Facts } from './conditions'
export { CONDITION_MAX, declaredCondition, declaredText } from './conditions'
export type {
    CommandBarButton,
    CommandMenuContext,
    CommandMenuItem,
    ContextMenuItem,
    DocumentMenuTarget,
    ExtensionConditions,
    ExtensionMenuTarget,
    GraphSidebarButton,
    MenuTarget,
    MenuTask,
    TabMenuTarget,
    WikilinkMenuTarget,
} from './menus'
export type { ExtensionPersonalRecords, PersonalRecordCollection, PersonalRecordsChange } from './personal-records'
export type { ExtensionQuotes, MountedQuote, QuoteOptions, QuotedBlock } from './quotes'
export type { ExtensionGraphRecords } from './records'
export type { MountedSettingsSection, SettingsSection, SettingsSectionContext, SettingsSectionTab } from './settings-sections'
export type { MountedView, ViewContribution, ViewMountProps, ViewRef, ViewVisibility } from './views'
