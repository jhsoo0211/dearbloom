import { usesRemoteLetters } from '@/lib/letters/config';

const remote = usesRemoteLetters();

export const LETTER_DEVICE_NOTICE = remote ? {
  lead: '편지 번호로 다른 기기에서도 열 수 있어요.',
  body: '저장한 편지는 받는 분이 이 페이지에서 번호를 입력해 읽을 수 있어요. 편지 번호는 전할 분께만 알려 주세요.',
} as const : {

  lead: '지금은 편지를 쓴 그 기기에서만 열려요.',

  body: '편지는 우리 서버가 아니라 쓴 사람의 브라우저에 남아 있어요. 그래서 번호를 건네받아도 다른 기기에서는 아직 열리지 않아요. 어디서든 여는 길은 준비하고 있어요.',
} as const;

export const LETTER_DEVICE_NOTICE_TEXT = `${LETTER_DEVICE_NOTICE.lead} ${LETTER_DEVICE_NOTICE.body}`;

export const LETTER_OPEN_LEAD = remote ? '받으신 편지 번호를 적어 주세요. 저장된 편지를 찾아 열어 드려요.' :
  '받으신 편지 번호를 적어 주세요. 다만 지금 열리는 편지는 이 기기에서 쓴 편지뿐이에요.';

export const LETTER_NOT_FOUND = remote ? '그 번호로 편지를 찾지 못했어요. 번호를 한 번 더 확인해 주세요.' :
  '이 기기에서는 그 번호로 잠긴 편지를 찾지 못했어요. 번호를 한 번 더 봐 주시겠어요? 다른 기기에서 쓴 편지라면 여기서는 아직 열리지 않아요.';

export const LETTER_WAIT_NOTE = remote ? { lead: '번호가 여러 번 어긋났어요.', tail: '초 뒤에 번호를 다시 확인해 주세요.' } as const : {
  lead: '번호가 여러 번 어긋났어요.',
  tail: '초만 쉬었다가 다시 봐 주시겠어요? 다른 기기에서 쓴 편지라면 번호가 맞아도 여기서는 열리지 않아요.',
} as const;

export const LETTER_LIST_NOTE = remote ? '편지는 서버에 보관돼요. 이 브라우저의 정보를 지우면 내가 만든 편지를 고치거나 지울 수 없으니 주의해 주세요.' : '브라우저 저장소를 비우면 이 목록의 편지도 함께 사라져요.';

export const LETTER_LIST_EMPTY = '아직 만든 편지가 없어요. 처음 한 통을 쓰면 여기에 목록이 생겨요.';

export const LETTER_STUDIO_NOTICE = {
  strong: '이 편지는 저장돼요.',
  body: '추천 화면에 적는 이야기는 남기지 않지만, 편지는 남기려고 쓰는 글이니까요.',
} as const;

export const LETTER_SAVED_LEAD =
  '이 번호를 전할 분께만 알려 주세요. 편지를 여는 자리에 이 번호를 적으면 봉투가 열려요.';

export const LETTER_SAVED_NOTE = remote ? '편지 번호를 따로 적어 두세요. 저장 후에는 번호를 다시 보여 드릴 수 없어요.' : '번호는 편지 목록에서 다시 볼 수 있어요.';

/** 서버 저장에서는 번호를 사람이 정하지 않는다 — 저장할 때 만들어 드린다. */
export const LETTER_CODE_AUTO_HINT = '편지를 간직하면 열 글자 번호를 만들어 드려요.';

export const LETTER_CODE_KEEP_HINT =
  '편지 번호는 그대로예요. 번호를 잃어버렸거나 바꾸고 싶다면 새 번호를 받을 수 있어요.';

export const LETTER_CODE_RENEW_HINT =
  '간직하면 새 번호를 만들어 드려요. 전에 전한 번호로는 더 이상 열리지 않아요.';

/** 번호를 그대로 두고 고쳐 썼을 때 — 보여 줄 번호가 우리에게 없다(해시만 있다). */
export const LETTER_SAVED_KEPT_CODE = '편지를 고쳐 두었어요. 전에 전한 번호로 그대로 열려요.';

export function letterCodeHint(min: number, max: number): string {
  return `영문과 숫자로 ${min}~${max}자. 편지를 열 때 이 번호를 적게 돼요.`;
}
